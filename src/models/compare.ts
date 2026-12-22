// Delegate vs Claude on the same inputs (#223): each sample goes through `factory delegate` and through Claude,
// and the answers land side by side in one markdown report for the owner to judge. The runners are injected, so
// tests use the fake provider and a stubbed Claude.
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

/** Per kind of sample (its file name's prefix): the delegate task and the instruction both models get. */
export const SAMPLE_KINDS = {
  "job-log": {
    task: "job-log-summary",
    instruction:
      "Summarise this job log for the project owner in at most five lines: the outcome, what failed and why, the cost, and the next step.",
  },
  telegram: {
    task: "telegram-update",
    instruction:
      "Rewrite this status update as a Telegram message to the project owner: plain words, at most three sentences, the decision or action first.",
  },
} as const;
export type SampleKind = keyof typeof SAMPLE_KINDS;

export interface Sample {
  name: string;
  kind: SampleKind;
  /** The instruction, a blank line, then the sample text: what both models receive. */
  prompt: string;
}

export interface Answer {
  text: string;
  model: string;
  costUsd: number;
  ms: number;
  error?: string;
}

export type Runner = (s: Sample) => Promise<Answer>;

/** The samples in `dir`: `<kind>-<anything>.md` or `.txt`, sorted by name; other files are refused. */
export function loadSamples(dir: string): Sample[] {
  return readdirSync(dir)
    .filter((f) => /\.(md|txt)$/.test(f) && f !== "README.md")
    .sort()
    .map((f) => {
      const kind = (Object.keys(SAMPLE_KINDS) as SampleKind[]).find((k) => f.startsWith(`${k}-`));
      if (!kind) throw new Error(`${f}: name must start with ${Object.keys(SAMPLE_KINDS).join("- or ")}-`);
      const text = readFileSync(join(dir, f), "utf8").trim();
      return {
        name: basename(f).replace(/\.\w+$/, ""),
        kind,
        prompt: `${SAMPLE_KINDS[kind].instruction}\n\n${text}`,
      };
    });
}

/** Runs every sample through both runners, one call at a time; a failed call is reported, not thrown. */
export async function compareAll(samples: Sample[], delegate: Runner, claude: Runner) {
  const safe = async (run: Runner, s: Sample): Promise<Answer> => {
    const start = Date.now();
    try {
      return await run(s);
    } catch (e) {
      return { text: "", model: "?", costUsd: 0, ms: Date.now() - start, error: (e as Error).message };
    }
  };
  const rows = [];
  for (const s of samples)
    rows.push({ sample: s, delegate: await safe(delegate, s), claude: await safe(claude, s) });
  return rows;
}

const cell = (s: string) => s.trim().replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>") || "—";
const usd = (n: number) => `$${n.toFixed(4)}`;
const shown = (a: Answer) => (a.error ? `**failed:** ${a.error}` : a.text);

/** The side-by-side report: a cost and time table, then each sample's two answers and a verdict to fill in. */
export function compareReport(rows: Awaited<ReturnType<typeof compareAll>>, date: string): string {
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + f(r), 0);
  return [
    `# Delegate vs Claude, ${date}`,
    "",
    "Same input to both. Verdict per sample: `same`, `delegate worse` or `delegate better`; the delegate replaces",
    "Claude for a kind of task only where every sample of that kind is `same` or better.",
    "",
    "| Sample | Task | Delegate model | Delegate cost | Delegate ms | Claude model | Claude cost | Claude ms |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(
      (r) =>
        `| ${r.sample.name} | ${SAMPLE_KINDS[r.sample.kind].task} | ${r.delegate.model} | ${usd(r.delegate.costUsd)} | ${r.delegate.ms} | ${r.claude.model} | ${usd(r.claude.costUsd)} | ${r.claude.ms} |`,
    ),
    `| **Total** | | | ${usd(sum((r) => r.delegate.costUsd))} | | | ${usd(sum((r) => r.claude.costUsd))} | |`,
    "",
    ...rows.flatMap((r) => [
      `## ${r.sample.name}`,
      "",
      "| Delegate | Claude |",
      "| --- | --- |",
      `| ${cell(shown(r.delegate))} | ${cell(shown(r.claude))} |`,
      "",
      "Verdict: _to fill in_",
      "",
    ]),
  ].join("\n");
}
