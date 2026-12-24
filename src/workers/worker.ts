// A worker: takes the next job from the queue, runs it in a container on its backend, records the outcome.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { hostname, uptime } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  claimIssue,
  clearWaiting,
  readWaiting,
  releaseIssue,
  retryStart,
  runningJob,
  waitingSync,
} from "../jobs/waiting.js";
import { home as homePaths } from "../projects/home.js";
import {
  claimNext,
  finishJob,
  listQueue,
  requeueJob,
  takeOver,
  type QueuedJob,
  type StartedJob,
} from "../queue/queue.js";
import { readLedger } from "../jobs/job.js";
import { PINNED_DIR, pinGuards } from "../jobs/pin.js";
import { switchedOff, telegramOff } from "../telegram/switch.js";
import { isAlive } from "../watchdog/watchdog.js";
import {
  hasStarted,
  removeContainer,
  startContainer,
  waitForContainer,
  type Backend,
  type JobSpec,
} from "./backend.js";

/** Default image tag (docker/runner, `docker build -t ai-factory-runner -f docker/runner/Dockerfile .`). */
export const RUNNER_IMAGE = "ai-factory-runner";

/** Secrets the job needs, passed by name; set them in the worker's environment. */
export const JOB_SECRETS = [
  "CLAUDE_CODE_OAUTH_TOKEN",
  "ANTHROPIC_API_KEY",
  "GH_TOKEN",
  "FACTORY_TELEGRAM_BOT_TOKEN",
  "FACTORY_TELEGRAM_OWNER_ID",
];

/** Whether this is a cloud session, and which: a job in the container must not wait on Telegram there either. */
export const SESSION_VARIABLES = ["CLAUDE_CODE_REMOTE", "CLAUDE_CODE_REMOTE_SESSION_ID"];

/** Where the project's factory home is mounted inside the container. */
export const CONTAINER_HOME = "/home/node/factory-home";

/** Where the job's pinned guards are mounted, read-only (FACTORY_GUARDS in src/jobs/pin.ts). */
export const CONTAINER_GUARDS = "/guards";

/** Policy files of the home, mounted read-only over the (writable) home: a job cannot loosen them for later jobs. */
export const POLICY_FILES = ["decisions.yml", "activation.yml"];

const containerName = (job: QueuedJob) => `factory-job-${job.id}`;

/** One file for each start of a job. */
const containerLog = (home: string, job: StartedJob) =>
  join(homePaths.runs(home), `container-${job.id}-${job.started_at.replace(/[-:]|\.\d+/g, "")}.log`);

/**
 * The container for one queued job: clones the repository into /work and runs the issue headless. Its guards are
 * read-only: the pinned hooks and policy at /guards, the home's policy files, and the factory in the image.
 */
export function jobSpec(
  job: QueuedJob,
  there: { home: string; guards: string; policy: string[] },
  image = RUNNER_IMAGE,
  noTelegram = telegramOff() || switchedOff(),
): JobSpec {
  return {
    name: containerName(job),
    image,
    env: [
      ...JOB_SECRETS,
      ...SESSION_VARIABLES,
      `FACTORY_HOME=${CONTAINER_HOME}`,
      `FACTORY_GUARDS=${CONTAINER_GUARDS}`,
      "FACTORY_HEADLESS=1",
      // The worker holds the issue's claim, and starts the job again when it waits for a usage reset.
      `FACTORY_QUEUE_JOB=${job.id}`,
      // With its value, for each job: a worker that runs already follows too, and SSH drops names without one.
      ...(noTelegram ? ["FACTORY_TELEGRAM=off"] : []),
    ],
    mounts: [
      { source: there.home, target: CONTAINER_HOME },
      { source: there.guards, target: CONTAINER_GUARDS, readOnly: true },
      ...there.policy.map((f) => ({
        source: join(there.home, f),
        target: `${CONTAINER_HOME}/${f}`,
        readOnly: true,
      })),
    ],
    command: ["factory-job", job.repo, String(job.issue)],
  };
}

export interface WorkResult {
  job: QueuedJob;
  status: string;
  exitCode: number;
  /** The owner heard that this job goes on by itself, and it does not. */
  gaveUp?: boolean;
  /** The container's output, when it ran. */
  log: string;
}

export interface WorkOptions {
  /** This worker's name (`workerName`), recorded on the job. */
  worker: string;
  /** A project's factory home on this machine. */
  homeOf: (project: string) => string;
  /** The factory checkout whose hooks are pinned for each job. */
  factoryRoot: string;
  /** Where each job's guards are pinned: outside every home, which the job can write. */
  guardsBase: string;
  image?: string;
  now?: () => Date;
}

const workerPlace = (backend: Backend) => (backend.name === "local" ? "" : ` ${backend.name}`);

/** Says which process on which machine has a job, and where its containers run. */
export const workerName = (backend: Backend, pid = process.pid): string =>
  `${hostname()}-${pid}${workerPlace(backend)}`;

/** The job's worker ran on this machine, with the same place for its containers, and its process has ended. */
function workerGone(job: StartedJob, worker: string, backend: Backend, now: Date): boolean {
  const pid = Number(worker.slice(hostname().length + 1, worker.length - workerPlace(backend).length));
  if (!pid || worker !== workerName(backend, pid)) return false;
  // From before the computer started: the number belongs to another program.
  return !isAlive(pid) || Date.parse(job.started_at) < now.getTime() - uptime() * 1000;
}

/**
 * Takes a running job whose worker has ended, with its issue; `started` when it left a container. A job whose
 * container cannot be asked for now stays as it is.
 */
function takeOrphan(
  db: DatabaseSync,
  backend: Backend,
  o: WorkOptions,
  now: Date,
): { job: StartedJob; started: boolean } | undefined {
  for (const { status, worker, started_at, ...rest } of listQueue(db)) {
    if (status !== "running" || !worker || !started_at) continue;
    const job = { ...rest, started_at };
    if (!workerGone(job, worker, backend, now)) continue;
    const home = o.homeOf(job.project);
    if (!claimIssue(home, job.issue)) continue; // another worker was faster
    try {
      const started = hasStarted(backend, containerName(job));
      if (takeOver(db, job.id, worker, o.worker)) return { job, started };
    } catch (e) {
      console.error(`job ${job.id} (#${job.issue}): its worker has ended: ${(e as Error).message}`);
    }
    releaseIssue(home, job.issue);
  }
  return undefined;
}

/**
 * Brings a job to its end that a worker left behind when it was stopped, or else runs the next job that may start, if
 * any. The worker holds the issue meanwhile, wherever the container runs. A job that waits for a usage reset goes back
 * into the queue.
 */
export function workOne(db: DatabaseSync, backend: Backend, o: WorkOptions): WorkResult | undefined {
  const now = o.now ?? (() => new Date());
  const orphan = takeOrphan(db, backend, o, now());
  const job = orphan?.job ?? claimReady(db, o, now());
  if (!job) return undefined;
  const home = o.homeOf(job.project);
  if (!orphan && !claimIssue(home, job.issue)) {
    console.error(`job ${job.id} (#${job.issue}): already running on this machine`);
    if (readWaiting(home, job.issue)?.queue !== undefined) requeueJob(db, job.id);
    else finishJob(db, job.id, "already_running", now());
    return { job, status: "already_running", exitCode: 1, log: containerLog(home, job) };
  }
  try {
    const run = !orphan ? "start" : orphan.started ? "wait" : "ended";
    return runClaimed(db, backend, o, job, home, now, run);
  } finally {
    // Last: a start by hand must see the job in the queue or finished, not in between.
    releaseIssue(home, job.issue);
  }
}

function claimReady(db: DatabaseSync, o: WorkOptions, now: Date): StartedJob | undefined {
  return claimNext(db, o.worker, now, ({ project, issue }) => {
    const wait = readWaiting(o.homeOf(project), issue);
    // Started by hand just now: that start takes the job out of the queue, or fails and leaves it.
    return !wait || (Date.parse(wait.until) <= now.getTime() && !runningJob(o.homeOf(project), issue));
  });
}

/** What is left to do with a job's container: all, wait for the one an earlier worker started, or nothing. */
type ContainerRun = "start" | "wait" | "ended";

/** Runs a job in its container and records in the queue how it ended. */
function runClaimed(
  db: DatabaseSync,
  backend: Backend,
  o: WorkOptions,
  job: StartedJob,
  home: string,
  now: () => Date,
  run: ContainerRun,
): WorkResult {
  const log = containerLog(home, job);
  // A wait that was over when the job started is the one before this run.
  const earlier = readWaiting(home, job.issue);
  const before = earlier && earlier.until <= job.started_at ? earlier : undefined;
  const { exitCode, lost } =
    run === "ended" ? { exitCode: exitOf(home, job), lost: false } : runAndFetch(backend, o, job, home, run);
  if (run === "ended") cleanUp(backend, o, job);
  const wait = readWaiting(home, job.issue);
  const waits = wait?.queue !== undefined;
  // The same time as before: the job did not begin, e.g. without a network. Results that are lost hold what the job
  // spent: it must not go on without them.
  if (waits && exitCode !== 0 && !lost && (wait.until !== before?.until || retryStart(home, wait, now()))) {
    requeueJob(db, job.id);
    return { job, status: "waiting_usage", exitCode, log };
  }
  if (waits) clearWaiting(home, job.issue);

  const entry = lastEntry(home, job.issue);
  // An entry from before the wait is not this run's: its cost is part of what the job had spent.
  const own = entry?.status === "waiting_usage" ? undefined : entry;
  const status = exitCode === 0 ? "done" : own && own.status !== "done" ? own.status : "failed";
  const cost = own || before ? (before?.spentUsd ?? 0) + (own?.costUsd ?? 0) : undefined;
  finishJob(db, job.id, status, now(), cost);
  return { job, status, exitCode, log, ...(exitCode !== 0 && (waits || lost) ? { gaveUp: true } : {}) };
}

const lastEntry = (home: string, issue: number) =>
  readLedger(home)
    .filter((e) => e.issue === issue)
    .at(-1);

/** How a container ended that is gone. Without a log of this start the ledger's last entry is an earlier run's. */
const exitOf = (home: string, job: StartedJob): number =>
  existsSync(containerLog(home, job)) && lastEntry(home, job.issue)?.status === "done" ? 0 : 1;

const guardsOf = (o: WorkOptions, job: QueuedJob) => join(o.guardsBase, containerName(job));

/** Removes what a job needed only while it ran: its container and the guards pinned for it. */
function cleanUp(backend: Backend, o: WorkOptions, job: QueuedJob): void {
  removeContainer(backend, containerName(job));
  backend.unshare?.(join(guardsOf(o, job), PINNED_DIR));
  rmSync(guardsOf(o, job), { recursive: true, force: true });
}

/**
 * Shares the home with the backend, runs the container (or waits for the one that is there), fetches the home back and
 * cleans up; `lost` when the fetch failed. The container goes last: while it is there, a worker that takes the job over
 * can still get its results.
 */
function runAndFetch(
  backend: Backend,
  o: WorkOptions,
  job: StartedJob,
  home: string,
  run: "start" | "wait",
): { exitCode: number; lost: boolean } {
  let exitCode = 1;
  let shared = run === "wait";
  let lost = false;
  try {
    if (run === "start") {
      const guardsDir = guardsOf(o, job);
      pinGuards(o.factoryRoot, guardsDir, { home }, {});
      const there = backend.share(home);
      shared = true;
      const guards = backend.share(join(guardsDir, PINNED_DIR));
      const policy = POLICY_FILES.filter((f) => existsSync(join(home, f)));
      startContainer(backend, jobSpec(job, { home: there, guards, policy }, o.image));
    }
    const r = waitForContainer(backend, containerName(job));
    exitCode = r.exitCode;
    mkdirSync(homePaths.runs(home), { recursive: true });
    writeFileSync(containerLog(home, job), r.logs);
  } catch (e) {
    console.error(`job ${job.id} (#${job.issue}): ${(e as Error).message}`);
    removeContainer(backend, containerName(job)); // it may run still: nothing may write what is fetched now
  }
  // A copy that never got there in full has nothing new, only what an earlier job left.
  if (shared)
    try {
      backend.fetch(home, waitingSync(job.issue));
    } catch (e) {
      lost = true;
      console.error(`job ${job.id}: results not fetched back: ${(e as Error).message}`);
    }
  cleanUp(backend, o, job);
  return { exitCode, lost };
}
