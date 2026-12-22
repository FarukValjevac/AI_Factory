// The router: sends a call to the first model routed for its capability or task (routing.ts) and, on a rate
// limit, an error or a timeout, falls back to the next one after a backoff. Each fallback is logged; a call
// that no model answers throws one RoutingError naming every model tried. Each model is tried at most once.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  type ChatMessage,
  type ChatResult,
  type ModelProvider,
  modelUsageLog,
  providerFromEnv,
} from "./gateway.js";
import type { Capability } from "./registry.js";
import { loadRouting, modelsFor, type Routing } from "./routing.js";

export interface RouteCall {
  capability: Capability;
  /** A named task with its own model list in routing.yml. */
  task?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
}

export interface RouterOptions {
  routing: Routing;
  /** A provider that logs its calls (providerFromEnv). */
  provider: ModelProvider;
  /** The model usage log, where fallbacks are logged too. */
  log: string;
  /** Wait before the next model: backoffMs, doubled after each failure. */
  backoffMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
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

export function createRouter(o: RouterOptions) {
  const { backoffMs = 2_000, timeoutMs = 300_000, sleep = wait } = o;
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
      for (const [i, model] of chain.entries()) {
        if (attempts.length) await sleep(backoffMs * 2 ** (attempts.length - 1));
        try {
          return await withTimeout(
            o.provider.chat({
              model,
              messages: call.messages,
              maxTokens: call.maxTokens,
              temperature: call.temperature,
            }),
            timeoutMs,
          );
        } catch (e) {
          const reason = (e as Error).message;
          attempts.push({ model, reason });
          logFallback(call, model, reason, chain[i + 1]);
        }
      }
      throw new RoutingError(call.task ? `task ${call.task}` : call.capability, attempts);
    },
  };
}

/**
 * The router for a factory checkout (`root`) and, optionally, a project's factory home with its routing.yml:
 * the configured provider (FACTORY_MODEL_PROVIDER), logging to the model usage log. The entry point for callers.
 */
export function routerFromEnv(root: string, home?: string, env: NodeJS.ProcessEnv = process.env) {
  return createRouter({
    routing: loadRouting(root, home),
    provider: providerFromEnv(env),
    log: modelUsageLog(env),
  });
}
