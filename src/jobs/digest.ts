// Owner-facing job reports, shortened by the cheap model of the project's coding agent (#389, #426): the delegate
// comparison showed Haiku matching the larger models on job-log summaries. It runs on the agent's own login, so it
// needs no API key or OpenRouter credit; if it fails the report goes as it is.
import { SAMPLE_KINDS } from "../models/compare.js";
import { modelUsageLog, withUsageLog, type ChatRequest } from "../models/gateway.js";
import { hostModel, RUNTIMES } from "../runtimes/index.js";
import type { RuntimeName } from "../runtimes/runtime.js";

/** One question to the project's agent on its cheap model, logged in the model usage log. */
export const askHost = (host: RuntimeName) => async (req: Omit<ChatRequest, "model">) => {
  const { ask } = RUNTIMES[host];
  if (!ask) throw new Error(`the ${host} agent answers no single questions yet`);
  const provider = {
    name: host,
    chat: (r: ChatRequest) => ask(r.model, r.messages.map((m) => m.content).join("\n\n")),
  };
  return withUsageLog(provider, modelUsageLog()).chat({ ...req, model: hostModel(host, "cheap") });
};

/** Reports whose body is longer than this are shortened; shorter ones are already easy to read on a phone. */
export const REPORT_MAX = 600;

/** The report with its body (after the first blank line) summarised; the headline line stays as it is. */
export async function shortenReport(
  text: string,
  chat: (req: Omit<ChatRequest, "model">) => Promise<{ text: string }>,
  max = REPORT_MAX,
): Promise<string> {
  const cut = text.indexOf("\n\n");
  if (cut < 0 || text.length - cut - 2 <= max) return text;
  const head = text.slice(0, cut);
  try {
    const r = await chat({
      tags: { capability: "summaries", task: SAMPLE_KINDS["job-log"].task },
      messages: [
        {
          role: "user",
          content: `${SAMPLE_KINDS["job-log"].instruction} Plain text for Telegram: no Markdown.\n\n${text.slice(cut + 2)}`,
        },
      ],
    });
    return r.text.trim() ? `${head}\n\n${r.text.trim()}` : text;
  } catch {
    return text;
  }
}
