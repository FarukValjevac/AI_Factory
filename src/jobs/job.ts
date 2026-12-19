// One headless factory job: a GitHub issue in, a pull request out, within a dollar budget.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findCacheBreaks, parseStream, type CallUsage } from "../usage/stream.js";
import { parseClaudeOutput, type RunUsage } from "../evals/run.js";
import { guardFingerprint, pinGuards } from "./pin.js";

export interface Budgets {
  job_max_usd: number;
  daily_max_usd: number;
  max_retries: number;
}

export interface Issue {
  number: number;
  title: string;
  body: string;
  url: string;
}

export type JobStatus = "done" | "paused" | "budget_exceeded" | "refused_daily_cap" | "failed";

export interface JobResult {
  issue: number;
  status: JobStatus;
  attempts: number;
  costUsd: number;
  summary: string;
  pullRequest?: string;
  cacheBreaks: string[];
}

export interface LedgerEntry {
  day: string;
  issue: number;
  costUsd: number;
  status: JobStatus;
}

export interface JobDeps {
  /** Runs claude with these args in the repo; returns stdout. */
  claude: (args: string[], env: Record<string, string>) => string;
  /** Open PR that closes this issue, if any. */
  findPullRequest: (issue: number) => string | undefined;
  comment: (issue: number, text: string) => void;
  notify: (event: string, text: string) => void;
  now: () => Date;
}

/** How long a Bash call may wait for the owner: the decision policy timeout (4 h) plus a minute. */
export const DECISION_WAIT_MS = 241 * 60_000;

export const JOB_ALLOWED_TOOLS = [
  "Read",
  "Grep",
  "Glob",
  "Edit",
  "Write",
  "Agent",
  "TodoWrite",
  "Bash(npm run *)",
  "Bash(npm test *)",
  "Bash(npm ci)",
  "Bash(npx vitest *)",
  "Bash(npx tsc *)",
  "Bash(git status)",
  "Bash(git status *)",
  "Bash(git branch)",
  "Bash(git branch *)",
  "Bash(git show *)",
  "Bash(git rev-parse *)",
  "Bash(git merge *)",
  "Bash(git fetch *)",
  "Bash(git diff *)",
  "Bash(git log *)",
  "Bash(git switch *)",
  "Bash(git add *)",
  "Bash(git commit *)",
  "Bash(git push *)",
  "Bash(git pull *)",
  "Bash(gh pr create *)",
  "Bash(gh pr edit *)",
  "Bash(gh issue close *)",
  // Decision cards and FYIs reach the owner through the factory CLI (the Clerk's commands).
  "Bash(node factory/bin/factory.mjs decide *)",
  "Bash(node factory/bin/factory.mjs notify *)",
  "Bash(node factory/bin/factory.mjs log-decision *)",
  // Only into the job's own branches: guard-main blocks merges into the default branch in headless runs.
  "Bash(gh pr merge *)",
  "Bash(gh pr view *)",
  "Bash(gh pr checks *)",
  "Bash(gh pr list *)",
  "Bash(gh pr comment *)",
  "Bash(gh issue comment *)",
  "Bash(gh issue view *)",
  "Bash(ls *)",
  "Bash(cat *)",
  "Bash(grep *)",
  "Bash(head *)",
  "Bash(tail *)",
  "Bash(wc *)",
  "Bash(echo *)",
  "Bash(mkdir *)",
];

export function jobPrompt(issue: Issue, day: string, skillsDir = false): string {
  return [
    `Job: GitHub issue #${issue.number}. Date: ${day}.`,
    `Title: ${issue.title}`,
    "",
    issue.body.trim() || "(no description)",
    "",
    `Deliver it as a pull request: branch ${issue.number}-<slug>, body with "Closes #${issue.number}", every check green.`,
    "Never merge into the default branch: the owner merges that pull request. Task pull requests into this job's own branch may be merged once approved (gh pr merge --squash --delete-branch). Before finishing, remove the worktrees and local branches this job created. Decisions that are the owner's go through decision cards.",
    ...(skillsDir
      ? [
          "Project skills: create and edit them under skills/<name>/SKILL.md (.claude/skills links there; jobs cannot write inside .claude/).",
        ]
      : []),
  ].join("\n");
}

/** The project's own Lead (.claude/agents/lead.md), else the plugin's, which Claude Code names factory:lead. */
export function leadAgent(root: string): string {
  return existsSync(join(root, ".claude", "agents", "lead.md")) ? "lead" : "factory:lead";
}

export function buildJobArgs(
  issue: Issue,
  day: string,
  maxUsd: number,
  agent = "lead",
  extraTools: string[] = [],
  skillsDir = false,
): string[] {
  return [
    "-p",
    jobPrompt(issue, day, skillsDir),
    "--agent",
    agent,
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--max-budget-usd",
    maxUsd.toFixed(2),
    "--permission-mode",
    "acceptEdits",
    "--allowedTools",
    ...JOB_ALLOWED_TOOLS,
    ...extraTools.filter((t) => !JOB_ALLOWED_TOOLS.includes(t)),
  ];
}

const ledgerFile = (root: string) => join(root, ".factory", "runs", "ledger.jsonl");

export function readLedger(root: string): LedgerEntry[] {
  const f = ledgerFile(root);
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as LedgerEntry);
}

export function spentOn(ledger: LedgerEntry[], day: string): number {
  return ledger.filter((e) => e.day === day).reduce((s, e) => s + e.costUsd, 0);
}

/** How a run ended, and whether another attempt makes sense. */
/** Written by the approval bridge when it stops a run for the owner (Claude Code does not show its message in the output). */
export const pauseMarker = (root: string) => join(root, ".factory", "state", "paused.json");

export function classifyRun(usage: RunUsage, paused: boolean): { status: JobStatus; retry: boolean } {
  if (usage.subtype === "error_max_budget_usd") return { status: "budget_exceeded", retry: false };
  // Something stopped the run for the owner (the approval bridge, or a decision card that could not reach
  // them): a pause, even when the Lead then ended its turn cleanly.
  if (paused) return { status: "paused", retry: false };
  if (usage.ok) return { status: "done", retry: false };
  return { status: "failed", retry: true };
}

export function runJob(
  root: string,
  issue: Issue,
  budgets: Budgets,
  deps: JobDeps,
  extraTools: string[] = [],
): JobResult {
  const day = deps.now().toISOString().slice(0, 10);
  const spent = spentOn(readLedger(root), day);
  const remainingToday = budgets.daily_max_usd - spent;
  const base = { issue: issue.number, cacheBreaks: [] as string[] };

  if (remainingToday <= 0) {
    const r: JobResult = {
      ...base,
      status: "refused_daily_cap",
      attempts: 0,
      costUsd: 0,
      summary: `Daily cap reached: $${spent.toFixed(2)} of $${budgets.daily_max_usd} spent today.`,
    };
    deps.notify("budget_warning", `Job #${issue.number} not started. ${r.summary}`);
    deps.comment(
      issue.number,
      `🏭 Not started: ${r.summary} Re-label tomorrow or raise the cap in factory/activation.yml.`,
    );
    return r;
  }

  const dir = join(root, ".factory", "runs", `${issue.number}-${deps.now().getTime()}`);
  mkdirSync(dir, { recursive: true });
  let cost = 0;
  let attempts = 0;
  let status: JobStatus = "failed";
  let summary = "";
  const calls: CallUsage[] = [];
  // Every attempt runs the guards the job started with, whatever branch the job switches to.
  const pinned = pinGuards(root, dir);

  while (attempts <= budgets.max_retries) {
    const cap = Math.min(budgets.job_max_usd - cost, remainingToday - cost);
    if (cap <= 0.01) {
      status = "budget_exceeded";
      break;
    }
    if (attempts > 0 && guardFingerprint(root) !== pinned.fingerprint) {
      // A new claude process would load the changed hook settings: fail closed instead of retrying.
      summary = "The job changed .claude/settings.json or settings.local.json, so it was not retried.";
      break;
    }
    attempts++;
    rmSync(pauseMarker(root), { force: true });
    const stdout = deps.claude(
      buildJobArgs(issue, day, cap, leadAgent(root), extraTools, existsSync(join(root, "skills"))),
      {
        FACTORY_HEADLESS: "1",
        // The Clerk sends decision cards through Bash and a card waits up to the policy timeout (4 h);
        // without this, Bash cuts the wait off after 2 minutes. The job's budget and the runner's timeout still bound it.
        BASH_DEFAULT_TIMEOUT_MS: String(DECISION_WAIT_MS),
        BASH_MAX_TIMEOUT_MS: String(DECISION_WAIT_MS),
        ...pinned.env,
      },
    );
    writeFileSync(join(dir, `attempt-${attempts}.jsonl`), stdout);
    const usage = parseClaudeOutput(stdout);
    calls.push(...parseStream(stdout).calls);
    cost += usage.costUsd;
    summary = usage.summary;
    const outcome = classifyRun(usage, existsSync(pauseMarker(root)));
    status = outcome.status;
    if (!outcome.retry) break;
  }

  writeFileSync(join(dir, "usage.jsonl"), calls.map((c) => JSON.stringify(c)).join("\n") + "\n");
  appendFileSync(
    ledgerFile(root),
    JSON.stringify({ day, issue: issue.number, costUsd: cost, status }) + "\n",
  );

  const cacheBreaks = findCacheBreaks(calls);
  if (cacheBreaks.length)
    deps.notify("cache_break", `Job #${issue.number}: ${cacheBreaks.join(", ")} stopped reading the cache.`);
  const pullRequest = status === "done" ? deps.findPullRequest(issue.number) : undefined;

  const headline: Record<JobStatus, string> = {
    done: pullRequest ? `Pull request ready: ${pullRequest}` : "Finished, but no pull request was found.",
    paused: "Paused: waiting for your answer on Telegram.",
    budget_exceeded: `Stopped at the job budget ($${budgets.job_max_usd}).`,
    refused_daily_cap: "Not started (daily cap).",
    failed: `Failed after ${attempts} attempt(s).`,
  };
  const costLine = `Cost: $${cost.toFixed(2)} · attempts: ${attempts}`;
  deps.comment(
    issue.number,
    `🏭 ${headline[status]}\n\n${costLine}${summary ? `\n\n${summary.slice(0, 1500)}` : ""}`,
  );
  deps.notify(
    status === "budget_exceeded" ? "budget_warning" : "run_finished",
    `#${issue.number}: ${headline[status]} ${costLine}`,
  );

  return { ...base, status, attempts, costUsd: cost, summary, pullRequest, cacheBreaks };
}
