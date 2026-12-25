// What the helpers of an interactive job used, from the transcripts Claude Code keeps on this machine
// (~/.claude/projects/<folder>/<session>/subagents/). A helper belongs to a job when its first message names the job's
// folder, which every handoff does. Costs are list prices: on a subscription they compare jobs, they are no bill.
// shortcut: the transcript format is not a documented interface; a helper that cannot be read is left out.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { estimateCost } from "./stream.js";

export interface HelperCost {
  job: string;
  role: string;
  what: string;
  model: string;
  startedAt: string;
  minutes: number;
  /** Minutes with a command or tool running: tests, builds, waiting. The rest is the model. */
  toolMinutes: number;
  outputTokens: number;
  /** Tokens of the largest prompt: how full the helper's context got. */
  peakContext: number;
  costUsd: number;
}

interface Line {
  type?: string;
  timestamp?: string;
  message?: {
    id?: string;
    model?: string;
    usage?: Parameters<typeof estimateCost>[1];
    content?: string | { type?: string; id?: string; tool_use_id?: string; text?: string }[];
  };
}

const MINUTE = 60_000;

const parseLines = (jsonl: string): Line[] =>
  jsonl.split("\n").flatMap((l) => {
    try {
      return [JSON.parse(l) as Line];
    } catch {
      return [];
    }
  });

const hasMessage = (jsonl: string) => parseLines(jsonl).some((l) => l.message);

/** One transcript's cost; undefined when it belongs to no job under `jobsDir`. */
export function helperCost(
  jsonl: string,
  meta: { agentType?: string; description?: string },
  jobsDir: string,
): HelperCost | undefined {
  const lines = parseLines(jsonl);
  const first = lines.find((l) => l.type === "user")?.message?.content;
  const prompt = typeof first === "string" ? first : (first ?? []).map((b) => b.text ?? "").join("\n");
  const at = prompt.indexOf(`${jobsDir}/`);
  const job = at < 0 ? undefined : /^\w[\w.-]*/.exec(prompt.slice(at + jobsDir.length + 1))?.[0];
  if (!job) return undefined;

  // One API call is written as several lines with the same id; the last one has the final counts.
  const calls = new Map<string, NonNullable<Line["message"]>>();
  const open = new Map<string, number>();
  const spans: [number, number][] = [];
  const times: number[] = [];
  // A helper that gets another message later was not working in between.
  let idle = 0;
  for (const l of lines) {
    const t = Date.parse(l.timestamp ?? "");
    if (!l.message || Number.isNaN(t)) continue;
    const content = l.message.content;
    const message = typeof content === "string" || !content?.some((b) => b.type === "tool_result");
    if (l.type === "user" && message && times.length) idle += Math.max(0, t - times.at(-1)!);
    times.push(t);
    if (l.type === "assistant" && l.message.id && l.message.usage) calls.set(l.message.id, l.message);
    for (const b of Array.isArray(l.message.content) ? l.message.content : []) {
      if (b.type === "tool_use" && b.id) open.set(b.id, t);
      const from = b.type === "tool_result" && b.tool_use_id ? open.get(b.tool_use_id) : undefined;
      if (from !== undefined) spans.push([from, t]);
    }
  }
  if (!times.length) return undefined;
  // Tools can run side by side: count covered time once.
  let tools = 0;
  let end = 0;
  for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) {
    tools += Math.max(0, b - Math.max(a, end));
    end = Math.max(end, b);
  }
  const start = Math.min(...times);
  const used = [...calls.values()];
  return {
    job: job.replace(/\.$/, ""),
    role: (meta.agentType ?? "helper").replace(/^factory:/, ""),
    what: meta.description ?? "",
    model: used.at(-1)?.model ?? "unknown",
    startedAt: new Date(start).toISOString(),
    minutes: (Math.max(...times) - start - idle) / MINUTE,
    toolMinutes: tools / MINUTE,
    outputTokens: used.reduce((n, m) => n + (m.usage?.output_tokens ?? 0), 0),
    peakContext: Math.max(
      0,
      ...used.map(({ usage: u = {} }) =>
        [u.input_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens].reduce<number>(
          (n, t) => n + (t ?? 0),
          0,
        ),
      ),
    ),
    costUsd: used.reduce((n, m) => n + estimateCost(m.model ?? "", m.usage ?? {}), 0),
  };
}

/** Every job helper of the project at `root`, oldest first. */
export function readHelperCosts(root: string, jobsDir: string, claudeProjects: string): HelperCost[] {
  // Claude Code names a project's folder after its path; sessions in a worktree get a longer name.
  const prefix = root.replace(/[^A-Za-z0-9]/g, "-");
  const out: HelperCost[] = [];
  for (const p of existsSync(claudeProjects) ? readdirSync(claudeProjects) : []) {
    if (!p.startsWith(prefix)) continue;
    for (const f of readdirSync(join(claudeProjects, p), { recursive: true, encoding: "utf8" })) {
      if (!/^agent-.*\.jsonl$/.test(basename(f)) || basename(dirname(f)) !== "subagents") continue;
      const file = join(claudeProjects, p, f);
      const metaFile = file.replace(/\.jsonl$/, ".meta.json");
      let meta = {};
      try {
        meta = JSON.parse(readFileSync(metaFile, "utf8")) as object;
      } catch {
        // Without its description the helper still counts.
      }
      const c = helperCost(readFileSync(file, "utf8"), meta, jobsDir);
      if (c) out.push(c);
    }
  }
  return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

/**
 * Whether Claude Code kept any conversation here. A project thread in the cloud keeps none, so its helpers cannot be
 * counted; the file it writes there once a pull request is open holds only the link to it.
 */
export const hasTranscripts = (claudeProjects: string): boolean =>
  existsSync(claudeProjects) &&
  readdirSync(claudeProjects, { recursive: true, encoding: "utf8" }).some(
    (f) => f.endsWith(".jsonl") && hasMessage(readFileSync(join(claudeProjects, f), "utf8")),
  );

export const NO_CLOUD_COSTS =
  "Not available in this cloud session: it keeps no transcripts to read the numbers from. Helpers may have run all the same.";

const row = (cells: (string | number)[]) => `| ${cells.join(" | ")} |`;

/** One job: a line per helper. All jobs: a line per job. */
export function renderCosts(costs: HelperCost[], job?: string): string {
  const mine = job ? costs.filter((c) => c.job === job) : costs;
  if (!mine.length) return job ? `No helpers found for job ${job}.` : "No job helpers found.";
  const sum = (list: HelperCost[], k: "minutes" | "toolMinutes" | "costUsd") =>
    list.reduce((n, c) => n + c[k], 0);
  const cells = (list: HelperCost[]) => [
    sum(list, "minutes").toFixed(1),
    sum(list, "toolMinutes").toFixed(1),
    `${Math.round(Math.max(...list.map((c) => c.peakContext)) / 1000)}k`,
    `$${sum(list, "costUsd").toFixed(2)}`,
  ];
  const jobs = [...new Set(mine.map((c) => c.job))];
  return [
    row([
      job ? "Helper" : "Job",
      job ? "Model" : "Helpers",
      "Minutes",
      "of it tests, commands, waiting",
      "Peak context",
      "Cost",
    ]),
    row(["---", "---", "---:", "---:", "---:", "---:"]),
    ...(job
      ? mine.map((c) => row([`${c.role}: ${c.what}`, c.model, ...cells([c])]))
      : jobs.map((j) => {
          const list = mine.filter((c) => c.job === j);
          return row([j, list.length, ...cells(list)]);
        })),
    row(["Total", job ? "" : mine.length, ...cells(mine)]),
    "",
    "Cost at API list prices, without the main session; a subscription is not billed for it.",
  ].join("\n");
}
