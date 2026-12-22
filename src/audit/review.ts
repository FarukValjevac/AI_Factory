// Intake audit, step 2: a model reviews what the checks cannot judge (architecture, security design, test gaps,
// accessibility, performance, docs, naming). It reads a sample the checks point to (most changed and largest
// files, a few tests, the README) within a token budget, never the whole repository, and gets no tools.
import { spawnSync } from "node:child_process";
import { z } from "zod";
import { parseClaudeOutput } from "../evals/run.js";
import type { CheckResult, ChecksReport } from "./checks.js";

export const AREAS = [
  "architecture",
  "security",
  "tests",
  "accessibility",
  "performance",
  "docs",
  "naming",
] as const;

export const FindingSchema = z.object({
  area: z.string().min(1),
  title: z.string().min(1).max(120),
  evidence: z.string().min(1),
  files: z.array(z.string()).default([]),
  impact: z.enum(["high", "medium", "low"]),
  effort: z.enum(["small", "medium", "large"]),
});
export type Finding = z.infer<typeof FindingSchema>;

/** Default input budget per audit, in tokens (about 4 characters each). */
export const REVIEW_TOKENS = 40_000;
const PER_FILE_CHARS = 16_000;
const SKIP =
  /(^|\/)(package-lock\.json|[\w.-]+\.lock|node_modules|dist|build|vendor)(\/|$)|\.min\.|\.(png|jpe?g|gif|svg|ico|pdf|woff2?)$/i;
const TEST = /(^|\/)(tests?|__tests__)\/|\.(test|spec)\.\w+$/;

export interface Sample {
  file: string;
  text: string;
  truncated: boolean;
}

const filesIn = (c: CheckResult | undefined) =>
  Array.isArray(c?.data) ? (c.data as { file?: string }[]).flatMap((d) => (d.file ? [d.file] : [])) : [];

const fileList = (tracked: string[]) =>
  tracked
    .filter((f) => !SKIP.test(f))
    .join("\n")
    .slice(0, 8_000);

/** Files to read, in order: most changed, largest, two tests, the README; within `budgetTokens`. */
export function sampleFiles(
  checks: CheckResult[],
  tracked: string[],
  read: (file: string) => string | undefined,
  budgetTokens = REVIEW_TOKENS,
): Sample[] {
  const by = (id: string) => checks.find((c) => c.id === id);
  const order = [
    ...filesIn(by("hotspots")),
    ...filesIn(by("file-sizes")),
    ...tracked.filter((f) => TEST.test(f)).slice(0, 2),
    ...tracked.filter((f) => /^readme(\.|$)/i.test(f)),
  ].filter((f, i, all) => all.indexOf(f) === i && tracked.includes(f) && !SKIP.test(f));
  const out: Sample[] = [];
  let chars = budgetTokens * 4 - 6_000 - fileList(tracked).length; // room for the instructions, the file list and the check results
  for (const file of order) {
    if (chars < 1_000) break;
    const text = read(file);
    if (text === undefined) continue;
    const cut = Math.min(text.length, PER_FILE_CHARS, chars);
    out.push({ file, text: text.slice(0, cut), truncated: cut < text.length });
    chars -= cut;
  }
  return out;
}

export function reviewPrompt(checks: CheckResult[], samples: Sample[], tracked: string[]): string {
  return [
    "You are auditing an existing code base before new work starts on it. Automated checks already ran; their",
    "results are below. Judge only what they cannot: architecture and coupling, security design (auth, input",
    "handling, data protection), test gaps on critical logic, accessibility and UX, performance hot spots, docs and",
    "naming. You see a sample of files, not the whole repository; do not guess about files you have not seen.",
    "Failed checks are already findings: do not repeat them.",
    "In `files`, cite the code that proves or disproves the finding, not only the docs that mention it; you may name",
    "paths from the file list that you have not read. They are read afterwards to check the finding.",
    "",
    `Answer with a JSON array only, no prose. Each item: {"area": one of ${AREAS.join("|")}, "title": short, `,
    '"evidence": what you saw and where, "files": ["path:line", ...], "impact": "high"|"medium"|"low", ',
    '"effort": "small"|"medium"|"large"}. At most 12 items, the most important first. [] if nothing stands out.',
    "",
    "## Check results",
    ...checks.map(
      (c) => `- ${c.id} (${c.area}): ${c.status}: ${c.detail.replace(/\s+/g, " ").slice(0, 200)}`,
    ),
    "",
    "## File list",
    fileList(tracked),
    "",
    "## Files",
    ...samples.map((s) => `### ${s.file}${s.truncated ? " (truncated)" : ""}\n\`\`\`\n${s.text}\n\`\`\``),
  ].join("\n");
}

export const REVIEW_MODEL = "sonnet";
export const REVIEW_MAX_USD = 2;

/** Headless and without tools: the model sees only the prompt. */
export function reviewArgs(prompt: string, model = REVIEW_MODEL, maxUsd = REVIEW_MAX_USD): string[] {
  return [
    "-p",
    prompt,
    "--output-format",
    "json",
    "--no-session-persistence",
    "--tools",
    "",
    "--model",
    model,
    "--max-budget-usd",
    maxUsd.toFixed(2),
    // Only this prompt: no default instructions, MCP tools or skills (56k tokens down to under 2k per call).
    "--system-prompt",
    "You audit code bases. Answer exactly in the format the user asks for.",
    "--strict-mcp-config",
    "--disable-slash-commands",
  ];
}

/** The JSON array in a model answer, also from a fenced block; undefined when it does not parse. */
export function jsonArray(answer: string): unknown[] | undefined {
  const start = answer.indexOf("[");
  const end = answer.lastIndexOf("]");
  if (start < 0 || end < start) return [];
  try {
    const raw: unknown = JSON.parse(answer.slice(start, end + 1));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return undefined;
  }
}

/** The findings in a model answer; items that do not fit the schema are counted, not kept. */
export function parseFindings(answer: string): { findings: Finding[]; dropped: number } {
  const items = jsonArray(answer);
  if (!items) return { findings: [], dropped: 1 };
  const findings = items.flatMap((i) => {
    const p = FindingSchema.safeParse(i);
    return p.success ? [p.data] : [];
  });
  return { findings, dropped: items.length - findings.length };
}

export interface ReviewReport {
  ok: boolean;
  findings: Finding[];
  dropped: number;
  sampled: string[];
  budget: {
    tokens: number;
    promptTokens: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
  };
  error?: string;
}

export interface ReviewDeps {
  /** Runs `claude` with the arguments and returns its stdout. */
  claude: (args: string[]) => string;
  tracked: string[];
  read: (file: string) => string | undefined;
  budgetTokens?: number;
}

export function review(checks: ChecksReport, deps: ReviewDeps): ReviewReport {
  const tokens = deps.budgetTokens ?? REVIEW_TOKENS;
  const samples = sampleFiles(checks.checks, deps.tracked, deps.read, tokens);
  const prompt = reviewPrompt(checks.checks, samples, deps.tracked);
  const stdout = deps.claude(reviewArgs(prompt));
  const usage = parseClaudeOutput(stdout);
  let answer = "";
  try {
    answer = String((JSON.parse(stdout) as { result?: unknown }).result ?? "");
  } catch {
    // no JSON: usage.ok is false and the error says so
  }
  const { findings, dropped } = parseFindings(answer);
  return {
    ok: usage.ok,
    findings,
    dropped,
    sampled: samples.map((s) => s.file),
    budget: {
      tokens,
      promptTokens: Math.ceil(prompt.length / 4),
      inputTokens: usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens,
      outputTokens: usage.outputTokens,
      costUsd: usage.costUsd,
    },
    ...(usage.ok
      ? {}
      : { error: `review did not finish (${usage.subtype}): ${usage.summary.slice(0, 300)}` }),
  };
}

/** The project's committed files and a reader for them at `commit`. */
export function gitTree(root: string, commit: string) {
  const git = (...a: string[]) =>
    spawnSync("git", ["-C", root, ...a], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return {
    tracked: git("ls-tree", "-r", "--name-only", "-z", commit).stdout.split("\0").filter(Boolean),
    read: (file: string) => {
      const r = git("show", `${commit}:${file}`);
      return r.status === 0 && !r.stdout.includes("\0") ? r.stdout : undefined;
    },
  };
}
