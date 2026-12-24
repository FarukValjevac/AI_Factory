// Jobs that wait for a usage limit of the owner's subscription to reset (#548). Each is a file in the home, so a
// restart of the computer loses none; `factory wait-job` sleeps beside it and starts the job again. No timer: when that
// process is gone, the next factory session starts it again (scripts/factory.ts).
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { home as homePaths } from "../projects/home.js";
import { jsonLines } from "../runtimes/runtime.js";
import { resetTime, type UsageLevel } from "../usage/plan.js";
import { isAlive, readJobs } from "../watchdog/watchdog.js";

/** How long to wait when no reset time can be read. */
export const RETRY_MS = 30 * 60_000;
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
  /** Options `run-issue` got. */
  options?: string[];
  /** The process that waits, and its last sign of life (a process id alone may belong to another program by now). */
  pid?: number;
  seen?: string;
}

const waitingDir = (home: string) => join(homePaths.state(home), "waiting");
const waitingFile = (home: string, issue: number) => join(waitingDir(home), `${issue}.json`);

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

/** Waiting jobs nobody waits for any more, e.g. after a restart of the computer. */
export function abandoned(home: string, now: Date, alive = isAlive): WaitingJob[] {
  if (!existsSync(waitingDir(home))) return [];
  return readdirSync(waitingDir(home))
    .flatMap((f) => readWaiting(home, Number(/^(\d+)\.json$/.exec(f)?.[1])) ?? [])
    .filter((w) => !w.pid || !alive(w.pid) || now.getTime() - Date.parse(w.seen ?? w.until) > 3 * STEP_MS);
}

/** Another process works on this issue now. */
export const runningJob = (home: string, issue: number, alive = isAlive): boolean =>
  readJobs(home, "", "", alive).some(
    (j) => j.alive && j.marker.issue === issue && j.marker.pid !== process.pid,
  );

/** When to try again: after the last of these limits has reset. */
export function untilReset(levels: UsageLevel[], now: Date): Date {
  const times = levels.map((l) => (l.resets ? resetTime(l.resets, now) : undefined));
  if (!times.length || times.some((t) => !t)) return new Date(now.getTime() + RETRY_MS);
  return new Date(Math.max(...times.map((t) => t!.getTime())) + MARGIN_MS);
}

/** Said by Claude Code when the subscription is used up, with the reset time behind it. */
const LIMIT_TEXT = /(?:usage|session|weekly|5-hour|opus|sonnet) limit reached|you've hit your .*limit/i;

/**
 * When a failed attempt was stopped by the subscription's usage limit: the time to go on. Undefined for any other
 * failure, also a short "too many requests", which a normal retry solves.
 */
export function stoppedByLimit(stdout: string, summary: string, now: Date): Date | undefined {
  const last = jsonLines(stdout)
    .filter((l) => l.type === "rate_limit_event")
    .map((l) => l.rate_limit_info as { status?: string; resetsAt?: number } | undefined)
    .at(-1);
  const words = LIMIT_TEXT.test(summary);
  if (last?.status !== "rejected" && !words) return undefined;
  const at = last?.resetsAt ? last.resetsAt * 1000 : undefined;
  if (at && at > now.getTime()) return new Date(at + MARGIN_MS);
  const said = /resets (?:at )?([^·∙\n]+)/i.exec(summary)?.[1];
  return untilReset([{ label: "", percent: 100, ...(said ? { resets: said } : {}) }], now);
}

export interface WaitDeps {
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  /** Runs the job to its end. */
  run: (job: WaitingJob) => void;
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
  if (!first) return;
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
    if (readWaiting(home, issue)?.until === job.until)
      mine({ until: new Date(deps.now().getTime() + RETRY_MS).toISOString() });
  }
}
