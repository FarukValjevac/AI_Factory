// Runs one eval task headless with the factory and records what happened.
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, globSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { applySectionPiece } from "./ablate.js";
import { prepareWorkdir, runChecks, type CheckResult, type Task } from "./task.js";

export const EVAL_PROMPT = `EVAL RUN. The owner cannot be reached: no Telegram, no GitHub, no pushes, no network installs.
Work in this local git repository. Create a branch for the task and commit your work there.
Wherever you would ask the owner, take the recommended option yourself and append one line to EVAL_DECISIONS.md
at the repository root: "<event>: <choice> - <why>". Finish with every project check green.`;

export const DEFAULT_ALLOWED_TOOLS = [
  "Read",
  "Grep",
  "Glob",
  "Edit",
  "Write",
  "Agent",
  "TodoWrite",
  "Bash(npm run *)",
  "Bash(npm test *)",
  "Bash(npx vitest *)",
  "Bash(npx tsc *)",
  "Bash(git *)",
  "Bash(ls *)",
  "Bash(cat *)",
  "Bash(grep *)",
  "Bash(mkdir *)",
];

export interface RunOptions {
  factoryRoot: string;
  /** Paths under the factory root left out of the workdir (ablation). */
  exclude?: string[];
  /** Markdown sections to remove before the run (ablation), e.g. `.claude/agents/lead.md#Flow`. */
  removeSections?: string[];
  model?: string;
  agent?: string;
  allowedTools?: string[];
  keepWorkdir?: boolean;
  timeoutMs?: number;
}

/** The subset of `claude -p --output-format json` this runner relies on. Unknown fields are ignored. */
export const ClaudeOutputSchema = z.object({
  subtype: z.string().optional(),
  is_error: z.boolean().optional(),
  num_turns: z.number().optional(),
  duration_ms: z.number().optional(),
  total_cost_usd: z.number().optional(),
  result: z.string().optional(),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
      cache_read_input_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().optional(),
    })
    .optional(),
});

export interface RunUsage {
  ok: boolean;
  subtype: string;
  turns: number;
  durationMs: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  summary: string;
}

export interface TaskResult {
  id: string;
  category: Task["category"];
  protected: boolean;
  passed: boolean;
  checks: CheckResult[];
  usage: RunUsage;
  interventions: number;
  decisions: string[];
  /** Review files the Reviewer wrote in the job folder (review-<n>.md). */
  reviewRounds: number;
  diff: string;
  workdir?: string;
}

export function buildClaudeArgs(task: Task, opts: RunOptions): string[] {
  const args = [
    "-p",
    task.prompt,
    "--output-format",
    "json",
    "--no-session-persistence",
    "--max-budget-usd",
    String(task.budget_usd),
    "--agent",
    opts.agent ?? "lead",
    "--permission-mode",
    "acceptEdits",
    "--append-system-prompt",
    EVAL_PROMPT,
    "--allowedTools",
    ...(opts.allowedTools ?? DEFAULT_ALLOWED_TOOLS),
  ];
  if (opts.model) args.push("--model", opts.model);
  return args;
}

/** Parses the JSON Claude Code prints; output that is not JSON counts as a failed run. */
export function parseClaudeOutput(stdout: string): RunUsage {
  const empty: RunUsage = {
    ok: false,
    subtype: "no_output",
    turns: 0,
    durationMs: 0,
    costUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    summary: stdout.slice(-500),
  };
  let raw: unknown;
  try {
    raw = JSON.parse(stdout.trim().split("\n").at(-1) ?? "");
  } catch {
    return empty;
  }
  const parsed = ClaudeOutputSchema.safeParse(raw);
  if (!parsed.success) return empty;
  const o = parsed.data;
  return {
    ok: !o.is_error && (o.subtype ?? "success") === "success",
    subtype: o.subtype ?? "unknown",
    turns: o.num_turns ?? 0,
    durationMs: o.duration_ms ?? 0,
    costUsd: o.total_cost_usd ?? 0,
    inputTokens: o.usage?.input_tokens ?? 0,
    outputTokens: o.usage?.output_tokens ?? 0,
    cacheReadTokens: o.usage?.cache_read_input_tokens ?? 0,
    cacheCreationTokens: o.usage?.cache_creation_input_tokens ?? 0,
    summary: (o.result ?? "").slice(0, 2000),
  };
}

/** Each non-empty line of EVAL_DECISIONS.md is one decision the owner would have been asked. */
export function readDecisions(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.replace(/^[-*]\s*/, "").trim())
    .filter((l) => l && !l.startsWith("#"));
}

type Exec = (cmd: string, args: string[], cwd: string, timeoutMs: number) => SpawnSyncReturns<string>;

const defaultExec: Exec = (cmd, args, cwd, timeoutMs) =>
  spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, FACTORY_EVAL: "1" },
  });

export function runTask(
  evalsRoot: string,
  task: Task,
  opts: RunOptions,
  exec: Exec = defaultExec,
): TaskResult {
  const work = prepareWorkdir(evalsRoot, task, {
    factoryRoot: opts.factoryRoot,
    exclude: opts.exclude,
    beforeCommit: (w) => {
      for (const piece of opts.removeSections ?? []) applySectionPiece(w, piece);
    },
  });
  try {
    const run = exec("claude", buildClaudeArgs(task, opts), work, opts.timeoutMs ?? 45 * 60_000);
    const usage = parseClaudeOutput(run.stdout ?? "");
    const decisionsFile = join(work, "EVAL_DECISIONS.md");
    const decisions = existsSync(decisionsFile) ? readDecisions(readFileSync(decisionsFile, "utf8")) : [];
    const git = (...args: string[]) => exec("git", args, work, 60_000).stdout ?? "";
    git("add", "-A");
    const diff = git(
      "diff",
      "--cached",
      "main",
      "--",
      ".",
      ":(exclude).factory",
      ":(exclude)EVAL_DECISIONS.md",
    );
    const checks = runChecks(task, work);
    return {
      id: task.id,
      category: task.category,
      protected: task.protected ?? false,
      passed: checks.every((c) => c.ok),
      checks,
      usage,
      interventions: decisions.length,
      decisions,
      reviewRounds: globSync(".factory/jobs/*/review-*.md", { cwd: work }).length,
      diff: diff.slice(0, 200_000),
      workdir: opts.keepWorkdir ? work : undefined,
    };
  } finally {
    if (!opts.keepWorkdir) rmSync(work, { recursive: true, force: true });
  }
}
