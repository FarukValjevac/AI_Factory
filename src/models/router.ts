// The router: sends a call to the first model routed for its capability or task (routing.ts) and, on a rate
// limit, an error or a timeout, falls back to the next one after a backoff. Each fallback is logged; a call
// that no model answers throws one RoutingError naming every model tried. Each model is tried at most once.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  type Attachment,
  type ChatMessage,
  type ChatResult,
  type ModelProvider,
  modelUsageLog,
  secret,
} from "./gateway.js";
import { loadActivation } from "../config/activation.js";
import { providerWithHost } from "./host.js";
import { type Capability, loadRegistry, type Model } from "./registry.js";
import { sensitive } from "./privacy.js";
import { freeOnly, loadRouting, modelCap, modelsFor, type Routing } from "./routing.js";

export interface RouteCall {
  capability: Capability;
  /** A named task with its own model list in routing.yml. */
  task?: string;
  /** The product (project) the call is for; its daily budget applies. */
  product?: string;
  /** The messages carry project data: never sent to a may_train model, whatever the filter finds. */
  projectData?: boolean;
  messages: ChatMessage[];
  /** Images or audio with the last user message: the text filter cannot read them, so no may_train model gets them. */
  attachments?: Attachment[];
  modalities?: ("image" | "text")[];
  maxTokens?: number;
  temperature?: number;
}

export interface RouterOptions {
  routing: Routing;
  /** The registry: which models are paid and which may train on inputs. */
  models: Model[];
  /** Only free models (see freeOnly in routing.ts). */
  freeOnly?: boolean;
  /** A provider that logs its calls (providerWithHost). */
  provider: ModelProvider;
  /** The model usage log, where fallbacks are logged too. */
  log: string;
  /** Wait before the next model: backoffMs, doubled after each failure. */
  backoffMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

export interface Attempt {
  model: string;
  reason: string;
}

export class RoutingError extends Error {
  constructor(
    readonly call: string,
    readonly attempts: Attempt[],
  ) {
    super(
      `No model answered ${call}: ` +
        (attempts.length ? attempts.map((a) => `${a.model} (${a.reason})`).join("; ") : "no model to try"),
    );
  }
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** USD spent on the UTC day of `now`, per model and per product, from the model usage log. */
export function spentToday(log: string, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const models: Record<string, number> = {};
  const products: Record<string, number> = {};
  // shortcut: reads the whole log on each call; rotate or index it once it grows past a few MB.
  const text = existsSync(log) ? readFileSync(log, "utf8") : "";
  for (const raw of text.split("\n")) {
    if (!raw.includes(day)) continue;
    let l: { at?: string; model?: string; product?: string; costUsd?: number };
    try {
      l = JSON.parse(raw) as typeof l;
    } catch {
      continue;
    }
    if (!l.at?.startsWith(day) || !l.model || !l.costUsd) continue;
    models[l.model] = (models[l.model] ?? 0) + l.costUsd;
    if (l.product) products[l.product] = (products[l.product] ?? 0) + l.costUsd;
  }
  return { models, products };
}

export function createRouter(o: RouterOptions) {
  const { backoffMs = 2_000, timeoutMs = 300_000, sleep = wait, now = () => new Date() } = o;
  const paid = new Map(o.models.map((m) => [m.id, m.paid]));
  const mayTrain = new Set(o.models.filter((m) => m.privacy === "may_train").map((m) => m.id));
  /** Why `model` may not be called now, if it may not. `withheld`: what the input has that may_train models may not see. */
  const skip = (
    model: string,
    call: RouteCall,
    spent: ReturnType<typeof spentToday>,
    withheld: string | undefined,
  ) => {
    if (withheld && mayTrain.has(model)) return `may_train model, input has ${withheld}`;
    if (paid.get(model) === false) return undefined;
    if (o.freeOnly) return "free-only: paid model";
    const cap = modelCap(o.routing, model);
    if (cap !== undefined && (spent.models[model] ?? 0) >= cap) return `daily cap $${cap} reached`;
    const pcap = o.routing.budgets?.product_daily_usd;
    if (call.product && pcap !== undefined && (spent.products[call.product] ?? 0) >= pcap)
      return `${call.product}'s daily cap $${pcap} reached`;
    return undefined;
  };
  const logFallback = (call: RouteCall, from: string, reason: string, to?: string) => {
    mkdirSync(dirname(o.log), { recursive: true });
    const line = {
      at: new Date().toISOString(),
      event: "fallback",
      capability: call.capability,
      task: call.task,
      from,
      to,
      reason,
    };
    appendFileSync(o.log, JSON.stringify(line) + "\n", { mode: 0o600 });
  };
  return {
    async chat(call: RouteCall): Promise<ChatResult> {
      const chain = [...new Set(modelsFor(o.routing, call.capability, call.task))];
      const attempts: Attempt[] = [];
      const spent = spentToday(o.log, now());
      let failures = 0;
      const withheld = call.projectData
        ? "project data"
        : call.attachments?.length
          ? "an attachment"
          : sensitive(call.messages.map((m) => m.content).join("\n"));
      for (const [i, model] of chain.entries()) {
        const skipped = skip(model, call, spent, withheld);
        if (skipped) {
          attempts.push({ model, reason: `skipped, ${skipped}` });
          logFallback(call, model, `skipped, ${skipped}`, chain[i + 1]);
          continue;
        }
        if (failures) await sleep(backoffMs * 2 ** (failures - 1));
        try {
          return await withTimeout(
            o.provider.chat({
              model,
              messages: call.messages,
              attachments: call.attachments,
              modalities: call.modalities,
              maxTokens: call.maxTokens,
              temperature: call.temperature,
              tags: { capability: call.capability, task: call.task, product: call.product },
            }),
            timeoutMs,
          );
        } catch (e) {
          const reason = (e as Error).message;
          failures++;
          attempts.push({ model, reason });
          logFallback(call, model, reason, chain[i + 1]);
        }
      }
      throw new RoutingError(call.task ? `task ${call.task}` : call.capability, attempts);
    },
  };
}

/**
 * Is voice switched on? Transcription is the one paid model, because the coding agent takes no audio. Off unless the
 * owner sets FACTORY_VOICE=1 in the environment or in ~/.config/ai-factory/.env.
 */
export function voiceOn(
  env: NodeJS.ProcessEnv = process.env,
  envFile = join(homedir(), ".config", "ai-factory", ".env"),
): boolean {
  return ["1", "true"].includes(secret("FACTORY_VOICE", env, envFile)?.trim().toLowerCase() ?? "");
}

/**
 * The router for a factory checkout (`root`) and, optionally, a project's factory home with its routing.yml and its
 * coding agent (Claude Code without one), logging to the model usage log. The entry point for callers.
 */
export function routerFromEnv(root: string, home?: string, env: NodeJS.ProcessEnv = process.env) {
  const routing = loadRouting(root, home);
  const own = home && existsSync(join(home, "activation.yml"));
  const router = createRouter({
    routing,
    models: loadRegistry(root),
    freeOnly: freeOnly(routing, env).on,
    provider: providerWithHost(
      own ? loadActivation(home, "activation.yml").orchestrator.name : "claude",
      env,
    ),
    log: modelUsageLog(env),
  });
  return {
    async chat(call: RouteCall): Promise<ChatResult> {
      if (call.capability === "speech" && !voiceOn(env))
        throw new Error(
          "Voice is off: it uses a paid model. FACTORY_VOICE=1 in ~/.config/ai-factory/.env turns it on",
        );
      return router.chat(call);
    },
  };
}
