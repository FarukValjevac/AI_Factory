// One headless factory job: a GitHub issue in, a pull request out, within a dollar budget.
import {
  criteriaOutcome,
  criteriaRule,
  parseCriteria,
  readCriteriaReport,
  tickBody,
  unmetComment,
} from "./criteria.js";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { home as homePaths } from "../projects/home.js";
import type { UsageLevel } from "../usage/plan.js";
import { findCacheBreaks, parseStream, type CallUsage } from "../usage/stream.js";
import { parseClaudeOutput, type RunUsage } from "../evals/run.js";
import { guardFingerprint, pinGuards } from "./pin.js";
import {
  clearWaiting,
  MAX_GUESSES,
  readWaiting,
  stoppedByLimit,
  untilReset,
  writeWaiting,
  type WaitingJob,
} from "./waiting.js";
import { isAlive, RUN_MARKER, type RunMarker } from "../watchdog/watchdog.js";
import { ciRule } from "../audit/ci.js";
import { EFFORT_RULES } from "./depth.js";
import { checkoutWarning, cleanupCompose, type CheckoutState, type DockerDeps } from "./hygiene.js";
import { RUNTIMES } from "../runtimes/index.js";
import { withLead, type RuntimeName } from "../runtimes/runtime.js";

export interface Budgets {
  job_max_usd: number;
  /** null: no daily cap. */
  daily_max_usd: number | null;
  max_retries: number;
  plan_max_percent: number;
}

export interface Issue {
  number: number;
  title: string;
  body: string;
  url: string;
}

export type JobStatus =
  | "done"
  | "incomplete"
  | "paused"
  | "budget_exceeded"
  | "refused_daily_cap"
  | "refused_plan_usage"
  | "waiting_usage"
  | "failed";

export interface JobResult {
  issue: number;
  status: JobStatus;
  attempts: number;
  costUsd: number;
  summary: string;
  pullRequest?: string;
  cacheBreaks: string[];
  /** Compose projects of job helpers removed after the run. */
  composeRemoved?: string[];
}

export interface LedgerEntry {
  day: string;
  issue: number;
  costUsd: number;
  status: JobStatus;
}

export interface JobDeps {
  /**
   * Runs the orchestrator (`bin`, claude when absent) with these args in the repo; returns stdout. `logFile` is
   * where the attempt's log goes: a runner that writes stdout there as it comes lets the watchdog follow the job live.
   */
  claude: (args: string[], env: Record<string, string>, logFile: string, bin?: string) => string;
  /**
   * The job's final pull request: open or merged into the default branch, its body closing this issue. Read-only;
   * may throw when GitHub cannot be read.
   */
  findPullRequest: (issue: number) => string | undefined;
  /** Tells the owner (Telegram). Nothing about the factory is ever posted to the project (lesson 42). */
  notify: (event: string, text: string) => void;
  now: () => Date;
  /** Limits of the agent's subscription at or above `max` percent that this job would hit; none when unreadable. */
  planLimits?: (max: number) => UsageLevel[];
  /** The job may wait for a usage limit to reset (waiting.ts); absent where nothing can start it again. */
  waits?: {
    options: string[];
    /** The queue's job this is: its worker starts it again. */
    queue?: number;
  };
  /** Docker, to remove the compose projects job helpers leave in worktrees; absent: no cleanup. */
  docker?: DockerDeps;
  /** The checkout's git state after the run, for a warning; undefined when it cannot be read. */
  checkout?: () => CheckoutState | undefined;
  /** The checkout's real path when it differs (symlinks): compose reports the path it was started from. */
  realRoot?: string;
  /**
   * Updates the job's issue: the new body (met criteria ticked) and an optional comment on unmet ones. The texts
   * never mention the factory. Absent: the issue is left as it is.
   */
  updateIssue?: (issue: number, body: string, comment?: string) => void;
}

/** Where a job runs and where the factory keeps its files. */
export interface JobPlace {
  /** The project checkout. */
  root: string;
  /** The project's factory home (src/projects/home.ts): notes, runs, state, policy. */
  home: string;
  /** The factory checkout, loaded with --plugin-dir so the factory:* roles and hooks come from outside the project. */
  pluginDir?: string;
  /** Absolute path of the factory CLI (factory/bin/factory.mjs). */
  cli?: string;
  /** The project's active library agents: a file with the --agents object, and their names. */
  agents?: { file: string; names: string[] };
  /** The project's orchestrator (activation.yml `orchestrator`); Claude Code when absent. */
  orchestrator?: { name: RuntimeName; model?: string };
}

/** How long a Bash call may wait for the owner: the decision policy timeout (4 h) plus a minute. */
export const DECISION_WAIT_MS = 241 * 60_000;

/** The factory CLI commands a job may run without asking. */
export const CLI_COMMANDS = [
  "decide",
  "notify",
  "log-decision",
  "agents",
  "delegate",
  "depth",
  "gate",
  "merge",
];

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
  // Decision cards and FYIs reach the owner through the factory CLI (the Clerk's commands): buildJobArgs allows
  // them with the CLI's absolute path. A rule with "$FACTORY_CLI" never matches (tested): Claude Code asks for
  // any command with a variable expansion.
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

/** The rule every role keeps in a project (lesson 42); also in the lead, implementer and reviewer instructions. */
export const INVISIBLE_RULE =
  "Hard rule: nothing of the factory may be visible in this project. No mention of the factory, its roles (lead, implementer, reviewer, clerk), jobs, notes, decision cards or the owner's channel in any project artifact: code, comments, docs, commit messages, branch names, pull requests, issues or comments. Write them as a regular developer of this project would. Only exception, and only when the owner asks for it: a sentence in the project's README.md that credits the AI Factory. It must be true for this project: say what was built without it.";

/** Every job's prompt says this: in `claude -p` the process exits when the Lead's turn ends. */
export const TURN_RULE =
  "The job ends when you end your turn: the process exits and any background work is lost. Run sub-agents in the foreground, or wait for every background one to finish before you end; never end your turn with work in flight. The job is finished only when its pull request into the default branch is open.";

/** Added to the prompt of an attempt that follows one which ended before the final pull request. */
export const RESUME_NOTE =
  "Resume: the previous attempt ended before the final pull request was opened. Continue from the state of the branches and the job notes; do not start over.";

/** Issue authors whose text a job may act on: on a public repository anyone else can open an issue. */
export const trustedAuthor = (association: string | undefined) =>
  ["OWNER", "MEMBER", "COLLABORATOR"].includes(association ?? "");

export function jobPrompt(
  issue: Issue,
  day: string,
  skillsDir = false,
  home?: string,
  cli?: string,
  resume = false,
  libraryAgents: string[] = [],
  root?: string,
): string {
  const ci = root ? ciRule(root) : undefined;
  return [
    `Job: GitHub issue #${issue.number}. Date: ${day}.`,
    `Title: ${issue.title}`,
    "",
    issue.body.trim() || "(no description)",
    "",
    `Deliver it as a pull request: branch ${issue.number}-<slug> (a slug from the issue, no other words), body with "Closes #${issue.number}", every check green.`,
    "Never merge into the default branch: the owner merges that pull request. Task pull requests into this job's own branch may be merged once approved (gh pr merge --squash --delete-branch). Do all edits in git worktrees: leave the main checkout on the default branch and clean (no switched branch, no uncommitted or untracked files). Before finishing, remove the worktrees and local branches this job created, and stop the containers it started (docker compose down). Decisions that are the owner's go through decision cards.",
    ...(home
      ? [
          `Job notes (spec, plan, reviews, cards): ${join(homePaths.jobs(home), String(issue.number))}/, outside the repository: never copy them into it or commit them. Templates: ${homePaths.templates(home)}/, golden examples: ${join(home, "golden-examples")}/, policy: ${homePaths.decisions(home)} and ${homePaths.activation(home)}. The factory CLI (<cli> in the instructions): node ${cli ?? "$FACTORY_CLI"} <command>, with the path written out.`,
        ]
      : []),
    ...(libraryAgents.length
      ? [`Library agents active in this project (call them by these names): ${libraryAgents.join(", ")}.`]
      : []),
    ...(ci ? [ci] : []),
    EFFORT_RULES,
    TURN_RULE,
    ...(home && parseCriteria(issue.body).some((c) => !c.checked)
      ? [criteriaRule(join(homePaths.jobs(home), String(issue.number)))]
      : []),
    INVISIBLE_RULE,
    ...(resume ? [RESUME_NOTE] : []),
    ...(skillsDir
      ? [
          "Project skills: create and edit them under skills/<name>/SKILL.md (.claude/skills links there; jobs cannot write inside .claude/; for a project's first skill also run `mkdir -p .claude && ln -s ../skills .claude/skills`).",
        ]
      : []),
  ].join("\n");
}

/** The project's own Lead (.claude/agents/lead.md), else the plugin's, which Claude Code names factory:lead. */
export function leadAgent(root: string): string {
  return existsSync(join(root, ".claude", "agents", "lead.md")) ? "lead" : "factory:lead";
}

/** The Lead's file for an orchestrator without Claude Code's --agent: the project's own, else the factory's. */
export function leadFile(root: string, pluginDir?: string): string {
  const own = join(root, ".claude", "agents", "lead.md");
  return existsSync(own) || !pluginDir ? own : join(pluginDir, ".claude", "agents", "lead.md");
}

export function buildJobArgs(
  issue: Issue,
  day: string,
  maxUsd: number,
  agent = "lead",
  extraTools: string[] = [],
  skillsDir = false,
  place?: Omit<JobPlace, "root">,
  resume = false,
  root?: string,
): string[] {
  const cliTools = place?.cli ? CLI_COMMANDS.map((c) => `Bash(node ${place.cli} ${c} *)`) : [];
  return [
    "-p",
    jobPrompt(issue, day, skillsDir, place?.home, place?.cli, resume, place?.agents?.names, root),
    "--agent",
    agent,
    // Only the library agents this project activates; the rest of the library stays unloaded.
    ...(place?.agents?.names.length ? ["--agents", place.agents.file] : []),
    // The factory's roles and hooks load from the factory checkout, and the notes go to the home: nothing in the repo.
    ...(place?.pluginDir ? ["--plugin-dir", place.pluginDir] : []),
    ...(place?.home ? ["--add-dir", place.home] : []),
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
    ...cliTools,
    ...extraTools.filter((t) => !JOB_ALLOWED_TOOLS.includes(t)),
  ];
}

const ledgerFile = (home: string) => join(homePaths.runs(home), "ledger.jsonl");

/** The job ledger of a project's factory home. */
export function readLedger(home: string): LedgerEntry[] {
  const f = ledgerFile(home);
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8")
    .split("\n")
    .map((l, i) => {
      if (!l) return [];
      try {
        return [JSON.parse(l) as LedgerEntry];
      } catch {
        // Fail loudly: skipping the line would drop recorded spend from the daily cap.
        throw new Error(`${f}:${i + 1} is not valid JSON; fix or remove that line`);
      }
    })
    .flat();
}

/** The caps of other jobs running in this home now (their run markers, live process). */
export function reservedByRunning(home: string, alive = isAlive): number {
  const runs = homePaths.runs(home);
  if (!existsSync(runs)) return 0;
  let sum = 0;
  for (const d of readdirSync(runs)) {
    const f = join(runs, d, RUN_MARKER);
    if (!existsSync(f)) continue;
    try {
      const m = JSON.parse(readFileSync(f, "utf8")) as RunMarker;
      if (m.pid !== process.pid && alive(m.pid)) sum += m.capUsd;
    } catch {
      // A marker being written right now: the next job start sees it.
    }
  }
  return sum;
}

export function spentOn(ledger: LedgerEntry[], day: string): number {
  return ledger.filter((e) => e.day === day).reduce((s, e) => s + e.costUsd, 0);
}

/** Written by the approval bridge when it stops a run for the owner (Claude Code does not show its message in the output). */
export const pauseMarker = (home: string) => join(homePaths.state(home), "paused.json");

/** How a run ended, and whether another attempt makes sense. */
export function classifyRun(usage: RunUsage, paused: boolean): { status: JobStatus; retry: boolean } {
  if (usage.subtype === "error_max_budget_usd") return { status: "budget_exceeded", retry: false };
  // Something stopped the run for the owner (the approval bridge, or a decision card that could not reach
  // them): a pause, even when the Lead then ended its turn cleanly.
  if (paused) return { status: "paused", retry: false };
  if (usage.ok) return { status: "done", retry: false };
  return { status: "failed", retry: true };
}

export function runJob(
  place: JobPlace,
  issue: Issue,
  budgets: Budgets,
  deps: JobDeps,
  extraTools: string[] = [],
): JobResult {
  const { root, home } = place;
  const day = deps.now().toISOString().slice(0, 10);
  const spent = spentOn(readLedger(home), day);
  // Jobs still running in this home reach the ledger only when they end: hold back their caps meanwhile.
  const reserved = reservedByRunning(home);
  const remainingToday = (budgets.daily_max_usd ?? Infinity) - spent - reserved;
  const base = { issue: issue.number, cacheBreaks: [] as string[] };
  // This job stopped at a usage limit before: it goes on with what it had left, and the owner knows already.
  const before = readWaiting(home, issue.number);
  const wait = (until: Date, job: Pick<WaitingJob, "started" | "attempts" | "spentUsd" | "guesses">) =>
    writeWaiting(home, {
      issue: issue.number,
      root,
      options: deps.waits?.options,
      ...(deps.waits?.queue !== undefined
        ? { queue: deps.waits.queue }
        : before?.pid
          ? { pid: before.pid, seen: deps.now().toISOString() }
          : {}),
      started: job.started,
      attempts: job.attempts,
      spentUsd: job.spentUsd,
      guesses: job.guesses,
      until: until.toISOString(),
    });

  if (remainingToday <= 0) {
    const r: JobResult = {
      ...base,
      status: "refused_daily_cap",
      attempts: 0,
      costUsd: 0,
      summary: `Daily cap reached: $${spent.toFixed(2)} of $${budgets.daily_max_usd} spent today${reserved ? `, $${reserved.toFixed(2)} held by running jobs` : ""}.`,
    };
    if (before && deps.waits) {
      wait(new Date(Date.parse(day) + 86_400_000 + 60_000), before); // the day of the cap ends at midnight UTC
      return r;
    }
    deps.notify(
      "budget_warning",
      `Job #${issue.number} not started. ${r.summary} Start it tomorrow or raise the cap in ${homePaths.activation(home)}.`,
    );
    return r;
  }

  const full = deps.planLimits?.(budgets.plan_max_percent) ?? [];
  if (full.length) {
    const used = full
      .map((l) => `${l.label} ${l.percent}% used${l.resets ? `, resets ${l.resets}` : ""}`)
      .join("; ");
    const r: JobResult = {
      ...base,
      status: "refused_plan_usage",
      attempts: 0,
      costUsd: 0,
      summary: `Plan usage is at the ${budgets.plan_max_percent}% limit for new jobs: ${used}.`,
    };
    if (deps.waits)
      wait(untilReset(full, deps.now()), before ?? { started: false, attempts: 0, spentUsd: 0 });
    if (!before || !deps.waits)
      deps.notify(
        "budget_warning",
        `Job #${issue.number} not started. ${r.summary} ${deps.waits ? "It starts by itself after the reset" : "Start it after the reset"}, or raise plan_max_percent in ${homePaths.activation(home)}${deps.waits ? " and start it now" : ""}.`,
      );
    return r;
  }

  const dir = join(homePaths.runs(home), `${issue.number}-${deps.now().getTime()}`);
  mkdirSync(dir, { recursive: true });
  let cost = 0;
  const spentBefore = before?.spentUsd ?? 0;
  let attempts = before?.attempts ?? 0;
  let status: JobStatus = "failed";
  let summary = "";
  let pullRequest: string | undefined;
  // Why the last attempt was incomplete; the next attempt is told to resume.
  let incomplete: string | undefined = before?.started ? "stopped by the usage limit" : undefined;
  // Set when the usage limit stopped the job: when to go on.
  let goOn: ReturnType<typeof stoppedByLimit>;
  const calls: CallUsage[] = [];
  // Every attempt runs the guards the job started with, whatever branch the job switches to.
  const pinned = pinGuards(root, dir, { home, cli: place.cli });
  // The watchdog (src/watchdog/) sees a running job by this marker; it goes when the job ends.
  const marker: RunMarker = {
    pid: process.pid,
    issue: issue.number,
    startedAt: deps.now().toISOString(),
    capUsd: Math.min(budgets.job_max_usd - spentBefore, remainingToday),
    attempt: 0,
  };
  // The run marker stands for the job from here on.
  writeFileSync(join(dir, RUN_MARKER), JSON.stringify(marker) + "\n");
  if (before) {
    clearWaiting(home, issue.number);
    // After a guessed time nobody knows yet whether it has.
    if (!before.guesses)
      deps.notify("budget_warning", `Job #${issue.number} goes on: the usage limit has reset.`);
  }

  // Compose projects before the run: those that appear during it in a helper's worktree are removed after it.
  const composeBefore = safe(() => deps.docker?.list());
  const name = place.orchestrator?.name ?? "claude";
  const runtime = name === "claude" ? undefined : RUNTIMES[name];
  let composeRemoved: string[] = [];

  try {
    while (attempts <= budgets.max_retries) {
      const cap = Math.min(budgets.job_max_usd - spentBefore - cost, remainingToday - cost);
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
      rmSync(pauseMarker(home), { force: true });
      writeFileSync(join(dir, RUN_MARKER), JSON.stringify({ ...marker, attempt: attempts }) + "\n");
      const logFile = join(dir, `attempt-${attempts}.jsonl`);
      const env = {
        FACTORY_HEADLESS: "1",
        FACTORY_HOME: home,
        // The Clerk sends decision cards through Bash and a card waits up to the policy timeout (4 h);
        // without this, Bash cuts the wait off after 2 minutes. The job's budget and the runner's timeout still bound it.
        BASH_DEFAULT_TIMEOUT_MS: String(DECISION_WAIT_MS),
        BASH_MAX_TIMEOUT_MS: String(DECISION_WAIT_MS),
        ...pinned.env,
      };
      const cli = pinned.env.FACTORY_CLI ?? place.cli;
      const skills = existsSync(join(root, "skills"));
      const lead = leadFile(root, place.pluginDir);
      const run = runtime?.job?.({
        prompt: withLead(
          lead,
          [],
          jobPrompt(issue, day, skills, home, cli, incomplete !== undefined, place.agents?.names, root),
          dirname(lead),
        ),
        root,
        home,
        dir,
        model: place.orchestrator?.model,
        bash: [...JOB_ALLOWED_TOOLS, ...extraTools, ...CLI_COMMANDS.map((c) => `Bash(node ${cli} ${c} *)`)]
          .map((t) => t.match(/^Bash\((.+)\)$/)?.[1])
          .filter((b): b is string => b !== undefined),
      });
      const stdout = run
        ? deps.claude(run.args, { ...env, ...run.env }, logFile, runtime?.bin)
        : deps.claude(
            buildJobArgs(
              issue,
              day,
              cap,
              leadAgent(root),
              extraTools,
              skills,
              {
                home,
                pluginDir: place.pluginDir,
                cli,
                agents: place.agents,
              },
              incomplete !== undefined,
              root,
            ),
            env,
            logFile,
          );
      writeFileSync(logFile, stdout);
      const parsed = run
        ? runtime!.parse(stdout, root, { factoryRoot: root, model: place.orchestrator?.model })
        : { usage: parseClaudeOutput(stdout), calls: parseStream(stdout).calls };
      const usage = parsed.usage;
      calls.push(...parsed.calls);
      cost += usage.costUsd;
      summary = usage.summary;
      const outcome = classifyRun(usage, existsSync(pauseMarker(home)));
      status = outcome.status;
      incomplete = undefined;
      if (status === "done") {
        // A clean end is not proof: the Lead may have ended its turn with sub-agents still working (lesson 43).
        const check = completionCheck(issue.number, deps.findPullRequest);
        pullRequest = check.pullRequest;
        if (!pullRequest) {
          status = "incomplete";
          incomplete = check.reason;
          if (check.retry) continue;
        }
      }
      if (!outcome.retry) break;
      goOn = deps.waits && stoppedByLimit(stdout, summary, deps.now());
      const tooOften = goOn?.guess && (before?.guesses ?? 0) >= MAX_GUESSES;
      if (goOn && !tooOften && guardFingerprint(root) === pinned.fingerprint) {
        attempts--; // the limit is not the job's fault
        status = "waiting_usage";
        break;
      }
    }
  } finally {
    rmSync(join(dir, RUN_MARKER), { force: true });
    if (deps.docker)
      composeRemoved = cleanupCompose(deps.docker, composeBefore, [
        root,
        ...(deps.realRoot ? [deps.realRoot] : []),
      ]);
  }

  // A finished job ticks the criteria its Lead reports as met and notes the unmet ones (#208).
  if (status === "done") {
    const crit = criteriaOutcome(
      issue.body,
      readCriteriaReport(join(homePaths.jobs(home), String(issue.number))),
    );
    if (deps.updateIssue && (crit.tick.length || crit.unmet.length)) {
      const update = deps.updateIssue;
      const failed =
        safe(
          () => (update(issue.number, tickBody(issue.body, crit.tick), unmetComment(crit.unmet)), false),
        ) ?? true;
      if (failed) crit.summary.unshift("Could not update the issue's acceptance criteria.");
    }
    if (crit.summary.length)
      summary = summary ? `${crit.summary.join("\n")}\n\n${summary}` : crit.summary.join("\n");
  }

  // The main checkout must stay on the default branch and clean; only warn, never reset or delete (lesson 46).
  const warning = checkoutWarning(safe(() => deps.checkout?.()));
  if (warning) summary = summary ? `${warning}\n\n${summary}` : warning;

  writeFileSync(join(dir, "usage.jsonl"), calls.map((c) => JSON.stringify(c)).join("\n") + "\n");
  appendFileSync(
    ledgerFile(home),
    JSON.stringify({ day, issue: issue.number, costUsd: cost, status }) + "\n",
  );

  if (status === "waiting_usage" && goOn)
    wait(goOn.until, {
      started: true,
      attempts,
      spentUsd: spentBefore + cost,
      guesses: goOn.guess ? (before?.guesses ?? 0) + 1 : 0,
    });

  const cacheBreaks = findCacheBreaks(calls);
  if (cacheBreaks.length)
    deps.notify("cache_break", `Job #${issue.number}: ${cacheBreaks.join(", ")} stopped reading the cache.`);
  const headline: Record<JobStatus, string> = {
    done: `Pull request ready: ${pullRequest}`,
    incomplete: `Incomplete after ${attempts} attempt(s): ${incomplete}`,
    paused: "Paused: waiting for your answer.",
    budget_exceeded: `Stopped at the job budget ($${budgets.job_max_usd}).`,
    refused_daily_cap: "Not started (daily cap).",
    refused_plan_usage: "Not started (plan usage).",
    waiting_usage: `Stopped by the usage limit of your plan. It goes on by itself after ${goOn?.until.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}.`,
    failed: `Failed after ${attempts} attempt(s).`,
  };
  const costLine =
    `Cost: $${cost.toFixed(2)} · attempts: ${attempts}` +
    (composeRemoved.length ? ` · removed leftover containers: ${composeRemoved.join(", ")}` : "");
  if (status !== "waiting_usage" || !before?.guesses)
    deps.notify(
      status === "budget_exceeded" ? "budget_warning" : "run_finished",
      `#${issue.number}: ${headline[status]} ${costLine}${summary ? `\n\n${summary.slice(0, 1500)}` : ""}`,
    );

  return { ...base, status, attempts, costUsd: cost, summary, pullRequest, cacheBreaks, composeRemoved };
}

const safe = <T>(f: () => T): T | undefined => {
  try {
    return f();
  } catch {
    return undefined;
  }
};

/**
 * Did a run that ended cleanly really finish? Only if the job's final pull request exists (open or merged into the
 * default branch, closing the issue). A lookup that fails is not retried: another attempt cannot fix GitHub.
 */
export function completionCheck(
  issue: number,
  find: JobDeps["findPullRequest"],
): { pullRequest?: string; reason?: string; retry: boolean } {
  try {
    const pullRequest = find(issue);
    if (pullRequest) return { pullRequest, retry: false };
    return {
      reason: `the run ended without a pull request into the default branch that closes #${issue} (work may have been left running in the background).`,
      retry: true,
    };
  } catch (e) {
    return { reason: `could not look for the pull request: ${(e as Error).message}`, retry: false };
  }
}

/** The pull request body closes this issue ("Closes #n", also fixes/resolves and their forms, any case). */
export function closesIssue(body: string | null | undefined, issue: number): boolean {
  return new RegExp(`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\\s*:?\\s+#${issue}\\b`, "i").test(body ?? "");
}

/** run-issue's exit code: 0 done, 5 paused, 7 incomplete, 1 otherwise (6 needs_kickoff is set before a job starts). */
export function jobExitCode(status: JobStatus): number {
  return status === "done" ? 0 : status === "paused" ? 5 : status === "incomplete" ? 7 : 1;
}
