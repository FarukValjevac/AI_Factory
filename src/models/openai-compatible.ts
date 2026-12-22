// A minimal client for OpenAI-compatible chat completion APIs (OpenRouter and others), over fetch.
import type { ChatRequest, ChatResult, ModelProvider } from "./gateway.js";

export interface OpenAICompatibleConfig {
  name: string;
  /** e.g. https://openrouter.ai/api/v1 */
  baseUrl: string;
  apiKey: string;
  /** Provider-specific request fields, merged into every request body. */
  extraBody?: Record<string, unknown>;
  timeoutMs?: number;
}

interface Completion {
  model?: string;
  choices?: { message?: { content?: string | null; images?: { image_url?: { url?: string } }[] } }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    cost?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
  error?: { message?: string };
}

export class ModelError extends Error {}

/** The messages as sent: attachments become content parts of the last user message, after its text. */
export function wireMessages(req: ChatRequest): unknown[] {
  if (!req.attachments?.length) return req.messages;
  const last = req.messages.findLastIndex((m) => m.role === "user");
  return req.messages.map((m, i) =>
    i === last ? { ...m, content: [{ type: "text", text: m.content }, ...req.attachments!] } : m,
  );
}

export function openAICompatible(cfg: OpenAICompatibleConfig): ModelProvider {
  // Never let the key reach an error message or a log, even when a server echoes it back.
  const redact = (s: string) => s.split(cfg.apiKey).join("[redacted]");
  return {
    name: cfg.name,
    async chat(req) {
      let res: Response;
      try {
        res = await fetch(`${cfg.baseUrl}/chat/completions`, {
          method: "POST",
          headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({
            ...cfg.extraBody,
            model: req.model,
            messages: wireMessages(req),
            ...(req.modalities ? { modalities: req.modalities } : {}),
            ...(req.maxTokens !== undefined ? { max_tokens: req.maxTokens } : {}),
            ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
          }),
          signal: AbortSignal.timeout(cfg.timeoutMs ?? 300_000),
        });
      } catch (e) {
        throw new ModelError(redact(`${cfg.name}: request failed: ${(e as Error).message}`));
      }
      const body = await res.text();
      let json: Completion | undefined;
      try {
        json = JSON.parse(body) as Completion;
      } catch {
        json = undefined;
      }
      if (!res.ok || !json || json.error) {
        const why = json?.error?.message ?? body.slice(0, 300);
        throw new ModelError(redact(`${cfg.name} ${req.model}: HTTP ${res.status}: ${why}`));
      }
      const u = json.usage ?? {};
      const message = json.choices?.[0]?.message;
      const images = (message?.images ?? []).flatMap((i) => (i.image_url?.url ? [i.image_url.url] : []));
      const result: ChatResult = {
        text: message?.content ?? "",
        model: json.model ?? req.model,
        input: u.prompt_tokens ?? 0,
        output: u.completion_tokens ?? 0,
        cacheRead: u.prompt_tokens_details?.cached_tokens ?? 0,
        costUsd: u.cost ?? 0,
        ...(images.length ? { images } : {}),
      };
      return result;
    },
  };
}
