// Runs one eval task headless with the factory and records what happened.
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { copyFileSync, existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { z } from "zod";
import { ActivationSchema, withTrialRole } from "../config/activation.js";
import {
  findCacheBreaks,
  parseStream,
  totalsByAgent,
  type AgentTotals,
  type CallUsage,
} from "../usage/stream.js";
import { applySectionPiece } from "./ablate.js";
import { prepareWorkdir, runChecks, type CheckResult, type Task } from "./task.js";

export const EVAL_PROMPT = `EVAL RUN. The owner cannot be reached: no Telegram, no GitHub, no pushes, no network installs.
Work in this local git repository. Create a branch for the task and commit your work there.
Wherever you would ask the owner, take the recommended option yourself and append one line to EVAL_DECISIONS.md
at the repository root: "<event>: <choice> - <why>". <event> is an event name from factory/decisions.yml, exactly as
written there; if none fits, use "unknown_event". Finish with every project check green.`;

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
  /** Role trial, "with" arm: the trial role becomes a core role in the workdir's factory/activation.yml. */
  trialRole?: string;
  /** Per-role model/effort for this run only (cost benchmark), e.g. `{ implementer: { model: "sonnet" } }`. */
  roles?: RoleOverrides;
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
  /** Cost and tokens per role, from the per-call usage log. */
  byAgent: Record<string, AgentTotals>;
  /** Roles whose conversation stopped reading the cache (see findCacheBreaks). */
  cacheBreaks: string[];
  /** Every API call of the run; written to <task>.usage.jsonl, not into the result JSON. */
  calls?: CallUsage[];
  diff: string;
  workdir?: string;
  /** The model never started, even on the retry (no output, 0 turns, no cost): not scored, rerun by --resume. */
  notStarted?: boolean;
}

export function buildClaudeArgs(task: Task, opts: RunOptions): string[] {
  const args = [
    "-p",
    task.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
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

/** Parses what Claude Code prints (json or stream-json); output without a result counts as a failed run. */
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
  // json format: one object. stream-json: the last `result` event (cost and turns are cumulative).
  let raw: unknown;
  for (const line of stdout.trim().split("\n").reverse()) {
    try {
      const o = JSON.parse(line) as { type?: string };
      if (o.type === undefined || o.type === "result") {
        raw = o;
        break;
      }
    } catch {
      // not JSON: keep looking
    }
  }
  if (raw === undefined) return empty;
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

/**
 * A run the model never worked on: Claude Code reported a result but no usage. That happens when the plan's usage
 * limit is reached or the login fails; scoring it as a failed task would look like a regression. Dry runs (no
 * output at all) are not invalid in this sense.
 */
export function invalidRun(u: RunUsage): boolean {
  return u.subtype !== "no_output" && u.costUsd === 0;
}

/**
 * A run the model never started: no result line at all, 0 turns, no cost (a crash or a hang before the first
 * call). Not a failed task: it says nothing about the factory. Dry runs look the same, so callers skip this check
 * for them.
 */
export function notStarted(u: RunUsage): boolean {
  return u.subtype === "no_output" && u.turns === 0 && u.costUsd === 0;
}

/** Runs a task, and once more if the model never started; still not started → marked, never scored as failed. */
export function runWithRetry(
  attempt: () => TaskResult,
  dryRun = false,
  log: (m: string) => void = console.log,
): TaskResult {
  const first = attempt();
  if (dryRun || !notStarted(first.usage)) return first;
  log(`retry ${first.id}: the model never started (no output, 0 turns)`);
  const second = attempt();
  if (!notStarted(second.usage)) return second;
  return { ...second, passed: false, notStarted: true };
}

/** Each non-empty line of EVAL_DECISIONS.md is one decision the owner would have been asked. */
export function readDecisions(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.replace(/^[-*]\s*/, "").trim())
    .filter((l) => l && !l.startsWith("#"));
}

export type Exec = (
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  env?: Record<string, string>,
) => SpawnSyncReturns<string>;

export const defaultExec: Exec = (cmd, args, cwd, timeoutMs, env = {}) =>
  spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, FACTORY_EVAL: "1", ...env },
  });

/** `effort:` from each agent file's front matter, keyed by agent name ("lead" for lead.md). */
export function agentEfforts(work: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of globSync(".claude/agents/*.md", { cwd: work })) {
    const front = readFileSync(join(work, f), "utf8").match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
    const name = front.match(/^name:\s*(\S+)/m)?.[1];
    const effort = front.match(/^effort:\s*(\S+)/m)?.[1];
    if (name && effort) out[name] = effort;
  }
  return out;
}

export type RoleOverrides = Record<string, { model?: string; effort?: string }>;

const MODELS = new Set(["opus", "sonnet", "haiku"]);
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

/** Parses `implementer=sonnet,lead=:medium,reviewer=sonnet:high` into overrides; throws on bad values. */
export function parseRoleOverrides(spec: string): RoleOverrides {
  const out: RoleOverrides = {};
  for (const part of spec.split(",").filter(Boolean)) {
    const m = /^([a-z][a-z-]*)=([a-z]*)(?::([a-z]+))?$/.exec(part.trim());
    if (!m) throw new Error(`bad role override "${part}": use role=model[:effort]`);
    const [, role, model, effort] = m as unknown as [string, string, string, string | undefined];
    if (model && !MODELS.has(model)) throw new Error(`unknown model "${model}" for ${role}`);
    if (effort && !EFFORTS.has(effort)) throw new Error(`unknown effort "${effort}" for ${role}`);
    if (!model && !effort) throw new Error(`override for ${role} sets nothing`);
    out[role] = { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  }
  return out;
}

/** Applies role overrides to the agent files of a workdir (front matter `model:` / `effort:` lines). */
export function applyRoleOverrides(work: string, roles: RoleOverrides): void {
  for (const [role, o] of Object.entries(roles)) {
    const path = join(work, ".claude", "agents", `${role}.md`);
    if (!existsSync(path)) throw new Error(`no role "${role}" (.claude/agents/${role}.md)`);
    const [, fm = "", body = ""] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(readFileSync(path, "utf8")) ?? [];
    let lines = fm.split("\n");
    for (const key of ["model", "effort"] as const) {
      const value = o[key];
      if (!value) continue;
      lines = lines.filter((l) => !l.startsWith(`${key}:`));
      lines.push(`${key}: ${value}`);
    }
    writeFileSync(path, `---\n${lines.join("\n")}\n---\n${body}`);
  }
}

/** Rewrites the workdir's activation so the trial role is used like a core role (comments are dropped). */
export function activateTrialRole(work: string, role: string): void {
  const path = join(work, "factory", "activation.yml");
  const cfg = withTrialRole(ActivationSchema.parse(parse(readFileSync(path, "utf8"))), role);
  const agent = join(work, ".claude", "agents", `${role}.md`);
  const library = join(work, "factory", "agent-library", `${role}.md`);
  // A candidate from the agent library is loaded like a core agent, in the eval copy only.
  if (!existsSync(agent) && existsSync(library)) {
    mkdirSync(join(work, ".claude", "agents"), { recursive: true });
    copyFileSync(library, agent);
  }
  if (!existsSync(agent))
    throw new Error(`trial role "${role}" is in neither .claude/agents/ nor factory/agent-library/`);
  writeFileSync(path, stringify(cfg));
}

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
      if (opts.trialRole) activateTrialRole(w, opts.trialRole);
      if (opts.roles) applyRoleOverrides(w, opts.roles);
    },
  });
  try {
    // The workdir's factory/ stands in for the project's factory home: notes go to factory/jobs/.
    const run = exec("claude", buildClaudeArgs(task, opts), work, opts.timeoutMs ?? 45 * 60_000, {
      FACTORY_HOME: join(work, "factory"),
      FACTORY_CLI: join(work, "factory", "bin", "factory.mjs"),
    });
    const usage = parseClaudeOutput(run.stdout ?? "");
    const { calls } = parseStream(run.stdout ?? "", agentEfforts(work));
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
      ":(exclude)factory/jobs",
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
      reviewRounds: globSync("factory/jobs/*/review-*.md", { cwd: work }).length,
      byAgent: totalsByAgent(calls),
      cacheBreaks: findCacheBreaks(calls),
      calls,
      diff: diff.slice(0, 200_000),
      workdir: opts.keepWorkdir ? work : undefined,
    };
  } finally {
    if (!opts.keepWorkdir) rmSync(work, { recursive: true, force: true });
  }
}
