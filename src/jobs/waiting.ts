// Jobs that wait for a usage limit of the owner's subscription to reset (#548). Each is a file in the home, so a
// restart of the computer loses none; `factory wait-job` sleeps beside it and starts the job again. No timer: when that
// process is gone, the next factory session starts it again (scripts/factory.ts). A job of the queue has no such process:
// its worker puts it back into the queue and starts it after the reset (src/workers/worker.ts, #561).
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { hostname, uptime } from "node:os";
import { dirname, join } from "node:path";
import { home as homePaths } from "../projects/home.js";
import { jsonLines } from "../runtimes/runtime.js";
import { resetTime, type UsageLevel } from "../usage/plan.js";
import { isAlive } from "../watchdog/watchdog.js";

/** How long to wait when no reset time can be read. */
export const RETRY_MS = 30 * 60_000;
/** After so many guessed waits the limit is no longer the likely reason: the job fails like any other. */
export const MAX_GUESSES = 3;
/** Starts in a row that did not work (no network, no checkout) before the wait ends: a day. */
export const MAX_FAILED_STARTS = 48;
/** Limits reset on the minute: a little later is safe. */
const MARGIN_MS = 2 * 60_000;
/** A sleeping computer stops timers, so a long wait is made of short ones. */
const STEP_MS = 5 * 60_000;

export interface WaitingJob {
  issue: number;
  /** The project checkout. */
  root: string;
  /** When to try again (ISO). */
  until: string;
  /** The job had begun: it goes on from its branches. */
  started: boolean;
  /** Attempts already used, without those the limit stopped. */
  attempts: number;
  /** Already spent by this job, for its own budget. */
  spentUsd: number;
  /** Stops in a row whose reset time could not be read; the owner heard of the first. */
  guesses?: number;
  /** Starts in a row that did not work. */
  failedStarts?: number;
  /** Options `run-issue` got. */
  options?: string[];
  /** The queue's job (its id): a worker starts it again, no process waits for it. */
  queue?: number;
  /** The process that waits, and its last sign of life (a process id alone may belong to another program by now). */
  pid?: number;
  seen?: string;
}

const waitingDir = (home: string) => join(homePaths.state(home), "waiting");
const waitingFile = (home: string, issue: number) => join(waitingDir(home), `${issue}.json`);

/** What a worker's job on another machine may change of these files: its own wait, not other jobs' waits and claims. */
export const waitingSync = (issue: number) => ({
  skip: ["state/running", "state/waiting"],
  mirror: `state/waiting/${issue}.json`,
});

export function readWaiting(home: string, issue: number): WaitingJob | undefined {
  try {
    return JSON.parse(readFileSync(waitingFile(home, issue), "utf8")) as WaitingJob;
  } catch {
    return undefined;
  }
}

export function writeWaiting(home: string, job: WaitingJob): void {
  mkdirSync(waitingDir(home), { recursive: true });
  const file = waitingFile(home, job.issue);
  writeFileSync(`${file}.new`, JSON.stringify(job, undefined, 2) + "\n");
  renameSync(`${file}.new`, file);
}

export const clearWaiting = (home: string, issue: number): void =>
  rmSync(waitingFile(home, issue), { force: true });

/** After a start that neither began the job nor gave it a new time: tries later. False after too many: the wait is over. */
export function retryStart(home: string, job: WaitingJob, now: Date): boolean {
  const failedStarts = (job.failedStarts ?? 0) + 1;
  if (failedStarts >= MAX_FAILED_STARTS) {
    clearWaiting(home, job.issue);
    return false;
  }
  writeWaiting(home, { ...job, failedStarts, until: new Date(now.getTime() + RETRY_MS).toISOString() });
  return true;
}

/** Waiting jobs nobody waits for any more, e.g. after a restart of the computer. The queue's belong to its worker. */
export function abandoned(home: string, now: Date, alive = isAlive): WaitingJob[] {
  if (!existsSync(waitingDir(home))) return [];
  return readdirSync(waitingDir(home))
    .flatMap((f) => readWaiting(home, Number(/^(\d+)\.json$/.exec(f)?.[1])) ?? [])
    .filter((w) => w.queue === undefined)
    .filter((w) => !w.pid || !alive(w.pid) || now.getTime() - Date.parse(w.seen ?? w.until) > 3 * STEP_MS);
}

/** When to try again: after the last of these limits has reset. */
export function untilReset(levels: UsageLevel[], now: Date): Date {
  const times = levels.map((l) => (l.resets ? resetTime(l.resets, now) : undefined));
  if (!times.length || times.some((t) => !t)) return new Date(now.getTime() + RETRY_MS);
  return new Date(Math.max(now.getTime(), ...times.map((t) => t!.getTime())) + MARGIN_MS);
}

/** Said by Claude Code when the subscription is used up, with the reset time behind it. */
const LIMIT_TEXT = /(?:usage|session|weekly|5-hour|opus|sonnet) limit reached|you've hit your .*limit/i;
/** A limit on money has no reset to wait for. */
const MONEY_TEXT = /spend|monthly|credit|billing/i;

interface LimitInfo {
  status?: string;
  resetsAt?: number;
  rateLimitType?: string;
  isUsingOverage?: boolean;
  errorCode?: string;
}

/**
 * When a failed attempt was stopped by the subscription's usage limit: the time to go on, and whether that is only a
 * guess. Undefined for any other failure: a limit on money, or a short "too many requests", which a retry solves.
 */
export function stoppedByLimit(
  stdout: string,
  summary: string,
  now: Date,
): { until: Date; guess: boolean } | undefined {
  const lines = jsonLines(stdout);
  // The latest word on each limit (five hours, seven days, one model): the run may have hit one and be near another.
  const limits = new Map<string | undefined, LimitInfo>();
  for (const l of lines) {
    if (l.type !== "rate_limit_event" || !l.rate_limit_info) continue;
    const info = l.rate_limit_info as LimitInfo;
    limits.set(info.rateLimitType, info);
  }
  const hit = [...limits.values()].filter(
    (l) => l.status === "rejected" && !l.isUsingOverage && !l.errorCode && l.rateLimitType !== "overage",
  );
  const lastError = lines.filter((l) => l.type === "assistant").at(-1)?.error;
  if (MONEY_TEXT.test(summary)) return undefined;
  if (!LIMIT_TEXT.test(summary) && !(hit.length && lastError === "rate_limit")) return undefined;
  const at = Math.max(0, ...hit.map((l) => (l.resetsAt ?? 0) * 1000));
  if (at > now.getTime()) return { until: new Date(at + MARGIN_MS), guess: false };
  const said = /resets (?:at )?([^·∙\n]+)/i.exec(summary)?.[1];
  const known = said && resetTime(said, now);
  return { until: untilReset([{ label: "", percent: 100, resets: said }], now), guess: !known };
}

/** Claims of this process; undefined before the first. */
let held: Set<string> | undefined;

function release(file: string): void {
  if (held?.delete(file) && readClaim(file) === myClaim()) rmSync(file, { force: true });
}

const myClaim = () => `${process.pid} ${hostname()}`;

/** Gives an issue back before this process ends. */
export const releaseIssue = (home: string, issue: number): void => release(claimFile(home, issue));

/** The work on an issue belongs to one process: false when another one has it. Given back when this process ends. */
export function claimIssue(home: string, issue: number, alive = isAlive, uptimeS = uptime()): boolean {
  const file = claimFile(home, issue);
  mkdirSync(dirname(file), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      writeFileSync(file, myClaim(), { flag: "wx" });
      if (!held) {
        held = new Set();
        process.once("exit", () => held?.forEach(release));
      }
      held.add(file);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const left = readClaim(file);
    if (claimed(file, alive, uptimeS)) return false;
    // Left by a process that was killed. Another start may have replaced it since: then that one has the issue.
    const aside = `${file}.${process.pid}`;
    try {
      renameSync(file, aside);
    } catch {
      continue; // gone already
    }
    if (readClaim(aside) !== left) {
      renameSync(aside, file);
      return false;
    }
    rmSync(aside, { force: true });
  }
  return false;
}

/** Takes an issue from whatever process has it, for an owner who knows that this is not a job. */
export const dropClaim = (home: string, issue: number): void =>
  rmSync(claimFile(home, issue), { force: true });

const claimFile = (home: string, issue: number) => join(homePaths.state(home), "running", String(issue));

function readClaim(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

function claimed(file: string, alive: (pid: number) => boolean, uptimeS: number): boolean {
  try {
    const pid = Number(readFileSync(file, "utf8").split(" ")[0]);
    // Empty: being written now. From before the computer started: the number belongs to another program.
    return !pid || (alive(pid) && Date.now() - statSync(file).mtimeMs < uptimeS * 1000);
  } catch {
    return false;
  }
}

/** Another process works on this issue now. */
export const runningJob = (home: string, issue: number, alive = isAlive): boolean =>
  claimed(claimFile(home, issue), alive, uptime());

export interface WaitDeps {
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  /** Runs the job to its end. */
  run: (job: WaitingJob) => void;
  /** Tells the owner that the job never started. */
  giveUp: (job: WaitingJob) => void;
  pid?: number;
}

/** Waits beside the job's file and starts the job at its time, until the file is gone or another process has taken over. */
export async function waitForJob(home: string, issue: number, deps: WaitDeps): Promise<void> {
  const pid = deps.pid ?? process.pid;
  const mine = (change: Partial<WaitingJob>): boolean => {
    const job = readWaiting(home, issue);
    if (job?.pid !== pid) return false;
    writeWaiting(home, { ...job, ...change, seen: deps.now().toISOString() });
    return true;
  };
  const first = readWaiting(home, issue);
  if (!first || first.queue !== undefined) return;
  writeWaiting(home, { ...first, pid, seen: deps.now().toISOString() });
  await deps.sleep(1000); // two that start together: the one that wrote last stays
  while (mine({})) {
    const job = readWaiting(home, issue)!;
    const left = Date.parse(job.until) - deps.now().getTime();
    if (left > 0) {
      await deps.sleep(Math.min(left, STEP_MS));
      continue;
    }
    deps.run(job);
    // Neither started nor waiting for a new time, e.g. no network right after the computer woke up.
    const after = readWaiting(home, issue);
    if (after?.pid === pid && after.until === job.until && !retryStart(home, after, deps.now()))
      deps.giveUp(job);
  }
}
