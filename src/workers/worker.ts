// A worker: takes the next job from the queue, runs it in a container on its backend, records the outcome.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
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
import { claimNext, finishJob, requeueJob, type QueuedJob } from "../queue/queue.js";
import { readLedger } from "../jobs/job.js";
import { PINNED_DIR, pinGuards } from "../jobs/pin.js";
import { switchedOff, telegramOff } from "../telegram/switch.js";
import { runInContainer, type Backend, type JobSpec } from "./backend.js";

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
    name: `factory-job-${job.id}`,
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
}

export interface WorkOptions {
  /** This worker's name, recorded on the job. */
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

/**
 * Runs the next job that may start, if any. The worker holds the issue meanwhile, wherever the container runs. A job
 * that waits for a usage reset goes back into the queue.
 */
export function workOne(db: DatabaseSync, backend: Backend, o: WorkOptions): WorkResult | undefined {
  const now = o.now ?? (() => new Date());
  const ready = ({ project, issue }: QueuedJob): boolean => {
    const wait = readWaiting(o.homeOf(project), issue);
    // Started by hand just now: that start takes the job out of the queue, or fails and leaves it.
    return !wait || (Date.parse(wait.until) <= now().getTime() && !runningJob(o.homeOf(project), issue));
  };
  const job = claimNext(db, o.worker, now(), ready);
  if (!job) return undefined;
  const home = o.homeOf(job.project);
  if (!claimIssue(home, job.issue)) {
    console.error(`job ${job.id} (#${job.issue}): already running on this machine`);
    if (readWaiting(home, job.issue)?.queue !== undefined) requeueJob(db, job.id);
    else finishJob(db, job.id, "already_running", now());
    return { job, status: "already_running", exitCode: 1 };
  }
  try {
    return runClaimed(db, backend, o, job, home, now);
  } finally {
    // Last: a start by hand must see the job in the queue or finished, not in between.
    releaseIssue(home, job.issue);
  }
}

/** Runs a job in its container and records in the queue how it ended. */
function runClaimed(
  db: DatabaseSync,
  backend: Backend,
  o: WorkOptions,
  job: QueuedJob,
  home: string,
  now: () => Date,
): WorkResult {
  const before = readWaiting(home, job.issue);
  const { exitCode, lost } = runAndFetch(backend, o, job, home);
  const wait = readWaiting(home, job.issue);
  const waits = wait?.queue !== undefined;
  // The same time as before: the job did not begin, e.g. without a network. Results that are lost hold what the job
  // spent: it must not go on without them.
  if (waits && exitCode !== 0 && !lost && (wait.until !== before?.until || retryStart(home, wait, now()))) {
    requeueJob(db, job.id);
    return { job, status: "waiting_usage", exitCode };
  }
  if (waits) clearWaiting(home, job.issue);

  const entry = readLedger(home)
    .filter((e) => e.issue === job.issue)
    .at(-1);
  // An entry from before the wait is not this run's: its cost is part of what the job had spent.
  const own = entry?.status === "waiting_usage" ? undefined : entry;
  const status = exitCode === 0 ? "done" : own && own.status !== "done" ? own.status : "failed";
  const cost = own || before ? (before?.spentUsd ?? 0) + (own?.costUsd ?? 0) : undefined;
  finishJob(db, job.id, status, now(), cost);
  return { job, status, exitCode, ...(exitCode !== 0 && (waits || lost) ? { gaveUp: true } : {}) };
}

/**
 * Shares the home with the backend, runs the container and fetches the home back; `lost` when that failed. The guards
 * pinned for the job are removed after it.
 */
function runAndFetch(
  backend: Backend,
  o: WorkOptions,
  job: QueuedJob,
  home: string,
): { exitCode: number; lost: boolean } {
  const guardsDir = join(o.guardsBase, `factory-job-${job.id}`);
  let exitCode = 1;
  let shared = false;
  let lost = false;
  try {
    pinGuards(o.factoryRoot, guardsDir, { home }, {});
    const there = backend.share(home);
    shared = true;
    const spec = jobSpec(
      job,
      {
        home: there,
        guards: backend.share(join(guardsDir, PINNED_DIR)),
        policy: POLICY_FILES.filter((f) => existsSync(join(home, f))),
      },
      o.image,
    );
    const r = runInContainer(backend, spec);
    exitCode = r.exitCode;
    mkdirSync(homePaths.runs(home), { recursive: true });
    writeFileSync(join(homePaths.runs(home), `container-${job.id}.log`), r.logs);
  } catch (e) {
    console.error(`job ${job.id} (#${job.issue}): ${(e as Error).message}`);
  } finally {
    backend.unshare?.(join(guardsDir, PINNED_DIR));
    rmSync(guardsDir, { recursive: true, force: true });
    // A copy that never got there in full has nothing new, only what an earlier job left.
    if (shared)
      try {
        backend.fetch(home, waitingSync(job.issue));
      } catch (e) {
        lost = true;
        console.error(`job ${job.id}: results not fetched back: ${(e as Error).message}`);
      }
  }
  return { exitCode, lost };
}
