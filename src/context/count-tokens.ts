import Anthropic from "@anthropic-ai/sdk";
import { estimateTokens, type TokenCounter } from "./budgets.js";

const MODEL = "claude-opus-5-5";

/**
 * Exact counts via the token-counting API when ANTHROPIC_API_KEY is set; otherwise the
 * conservative estimate. The fixed per-request overhead is measured once and subtracted.
 */
export function makeTokenCounter(): TokenCounter {
  if (!process.env.ANTHROPIC_API_KEY) return estimateTokens;
  const client = new Anthropic();
  const raw = async (text: string) =>
    (await client.messages.countTokens({ model: MODEL, messages: [{ role: "user", content: text }] }))
      .input_tokens;
  let overhead: Promise<number> | undefined;
  return async (text) => {
    overhead ??= raw(".");
    const [total, base] = await Promise.all([raw(text || "."), overhead]);
    return { tokens: Math.max(0, total - base), exact: true };
  };
}
