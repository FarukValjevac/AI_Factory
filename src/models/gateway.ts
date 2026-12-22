// The model gateway: every model call goes through one model-neutral interface, so switching a model or a
// provider is a config change. Providers: an OpenAI-compatible client (OpenRouter first, openai-compatible.ts) and a
// free, deterministic fake for tests and simulations (fake.ts).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";
import type { CallUsage } from "../usage/stream.js";
import { fakeProvider, loadFakeRules } from "./fake.js";
import { openAICompatible } from "./openai-compatible.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** A non-text part of the last user message, in the OpenAI-compatible shape (attachFile in media.ts builds one). */
export type Attachment =
  | { type: "image_url"; image_url: { url: string } }
  | { type: "input_audio"; input_audio: { data: string; format: string } };

export interface ChatRequest {
  /** The provider's model id, e.g. `anthropic/claude-sonnet-4.5` on OpenRouter. */
  model: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  /** Images or audio sent with the last user message. */
  attachments?: Attachment[];
  /** Output kinds asked for; ["image", "text"] for image generation. Text only when left out. */
  modalities?: ("image" | "text")[];
  /** Written to the usage log with the call, never sent to the model (e.g. capability, task, product). */
  tags?: Record<string, string | undefined>;
}

export interface ChatResult {
  text: string;
  /** The model that answered (a router may pick another than the one asked for). */
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  costUsd: number;
  /** Generated images as data URLs, when modalities asked for them. */
  images?: string[];
}

/** What every provider implements. */
export interface ModelProvider {
  readonly name: string;
  chat(req: ChatRequest): Promise<ChatResult>;
}

/** Where the gateway logs every call: FACTORY_MODEL_USAGE_LOG, else ~/.local/state/ai-factory/model-usage.jsonl. */
export function modelUsageLog(env: NodeJS.ProcessEnv = process.env): string {
  return env.FACTORY_MODEL_USAGE_LOG || join(homedir(), ".local", "state", "ai-factory", "model-usage.jsonl");
}

/** Wraps a provider so each call appends its tokens and cost to `file` (one CallUsage line, as job logs use). */
export function withUsageLog(provider: ModelProvider, file: string, agent = "gateway"): ModelProvider {
  return {
    name: provider.name,
    async chat(req) {
      const r = await provider.chat(req);
      const line: CallUsage & { at: string; provider: string; settings: object } = {
        ...req.tags,
        at: new Date().toISOString(),
        provider: provider.name,
        agent,
        instance: agent,
        model: r.model,
        input: r.input,
        output: r.output,
        cacheRead: r.cacheRead,
        cacheCreation: 0,
        costUsd: r.costUsd,
        // The settings the call used, so runs stay comparable.
        settings: { maxTokens: req.maxTokens, temperature: req.temperature },
      };
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, JSON.stringify(line) + "\n", { mode: 0o600 });
      return r;
    },
  };
}

/** Reads one variable from the environment, else from ~/.config/ai-factory/.env (without loading the file). */
export function secret(name: string, env: NodeJS.ProcessEnv, envFile: string): string | undefined {
  if (env[name]) return env[name];
  return existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8"))[name] || undefined : undefined;
}

/**
 * The configured provider, logging every call: FACTORY_MODEL_PROVIDER = openrouter (default) | local | fake.
 * Throws when OpenRouter has no key (FACTORY_OPENROUTER_API_KEY) or the provider is unknown.
 */
export function providerFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  envFile = join(homedir(), ".config", "ai-factory", ".env"),
): ModelProvider {
  const which = env.FACTORY_MODEL_PROVIDER || "openrouter";
  if (which === "fake") {
    const rules = env.FACTORY_FAKE_MODEL_RULES ? loadFakeRules(env.FACTORY_FAKE_MODEL_RULES) : [];
    return withUsageLog(fakeProvider(rules), modelUsageLog(env));
  }
  const local = env.FACTORY_LOCAL_BASE_URL ? localProvider(env.FACTORY_LOCAL_BASE_URL, env) : undefined;
  if (which === "local") {
    if (!local) throw new Error("FACTORY_MODEL_PROVIDER=local needs FACTORY_LOCAL_BASE_URL");
    return withUsageLog(local, modelUsageLog(env));
  }
  if (which !== "openrouter")
    throw new Error(`Unknown FACTORY_MODEL_PROVIDER: ${which} (openrouter, local or fake)`);
  const apiKey = secret("FACTORY_OPENROUTER_API_KEY", env, envFile);
  if (!apiKey)
    throw new Error("No OpenRouter key: set FACTORY_OPENROUTER_API_KEY in ~/.config/ai-factory/.env");
  const openrouter = openAICompatible({
    name: "openrouter",
    baseUrl: env.FACTORY_OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1",
    apiKey,
    // OpenRouter reports each call's cost in `usage.cost` when asked.
    extraBody: { usage: { include: true } },
  });
  // With a local server too, `local/<name>` models go there and everything else to OpenRouter.
  const both: ModelProvider = local
    ? { name: "openrouter+local", chat: (req) => (isLocal(req.model) ? local : openrouter).chat(req) }
    : openrouter;
  return withUsageLog(both, modelUsageLog(env));
}

const isLocal = (model: string) => model.startsWith("local/");

/**
 * A local OpenAI-compatible server (Ollama, vLLM, LM Studio): gets the model name without `local/`, costs nothing.
 * Most need no key; FACTORY_LOCAL_API_KEY is sent when the server wants one.
 */
export function localProvider(baseUrl: string, env: NodeJS.ProcessEnv = process.env): ModelProvider {
  const client = openAICompatible({
    name: "local",
    baseUrl: baseUrl.replace(/\/+$/, ""),
    apiKey: env.FACTORY_LOCAL_API_KEY || "no-key-needed",
  });
  return {
    name: "local",
    async chat(req) {
      const r = await client.chat({ ...req, model: req.model.replace(/^local\//, "") });
      return { ...r, model: isLocal(req.model) ? req.model : `local/${req.model}`, costUsd: 0 };
    },
  };
}
