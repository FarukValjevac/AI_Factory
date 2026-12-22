// Owner-facing job reports, shortened by a cheap model (#389): the delegate comparison showed a summaries model
// matching Claude on job-log summaries at a fraction of the cost. Without a model (no key, an error) the report
// goes as it is.
import type { RouteCall } from "../models/router.js";
import { SAMPLE_KINDS } from "../models/compare.js";

/** Reports whose body is longer than this are shortened; shorter ones are already easy to read on a phone. */
export const REPORT_MAX = 600;

/** The report with its body (after the first blank line) summarised; the headline line stays as it is. */
export async function shortenReport(
  text: string,
  chat: (call: RouteCall) => Promise<{ text: string }>,
  max = REPORT_MAX,
): Promise<string> {
  const cut = text.indexOf("\n\n");
  if (cut < 0 || text.length - cut - 2 <= max) return text;
  const head = text.slice(0, cut);
  try {
    const r = await chat({
      capability: "summaries",
      task: SAMPLE_KINDS["job-log"].task,
      // A job's report quotes the project: never to a model that trains on its input.
      projectData: true,
      maxTokens: 400,
      messages: [
        { role: "user", content: `${SAMPLE_KINDS["job-log"].instruction}\n\n${text.slice(cut + 2)}` },
      ],
    });
    return r.text.trim() ? `${head}\n\n${r.text.trim()}` : text;
  } catch {
    return text;
  }
}
