// A worker: takes the next job from the queue, runs it in a container on its backend, records the outcome.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { releaseContainerClaim, runningJob } from "../jobs/waiting.js";
import { home as homePaths } from "../projects/home.js";
import { claimNext, finishJob, type QueuedJob } from "../queue/queue.js";
import { readLedger } from "../jobs/job.js";
import { PINNED_DIR, pinGuards } from "../jobs/pin.js";
import { attributionOff } from "../jobs/rules.js";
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
<<<<<<< HEAD
  noAttribution = attributionOff(),
=======
  attribution = process.env.FACTORY_ATTRIBUTION,
>>>>>>> 563-owner-defaults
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
      // With its value, for each job: a worker that runs already follows too, and SSH drops names without one.
      ...(noTelegram ? ["FACTORY_TELEGRAM=off"] : []),
      // The guard in the container refuses texts that credit Claude, as here.
<<<<<<< HEAD
      ...(noAttribution ? ["FACTORY_ATTRIBUTION=off"] : []),
=======
      ...(attribution?.trim().toLowerCase() === "off" ? ["FACTORY_ATTRIBUTION=off"] : []),
>>>>>>> 563-owner-defaults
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
 * Runs the next job that may start, if any. The home is shared with the backend before the job and fetched back
 * after; the job's last ledger entry gives its cost. The guards pinned for the job are removed after it.
 */
export function workOne(db: DatabaseSync, backend: Backend, o: WorkOptions): WorkResult | undefined {
  const now = o.now ?? (() => new Date());
  const job = claimNext(db, o.worker, now());
  if (!job) return undefined;
  const home = o.homeOf(job.project);
  if (runningJob(home, job.issue)) {
    // The container could not see that process and would start a second run.
    console.error(`job ${job.id} (#${job.issue}): already running on this machine`);
    finishJob(db, job.id, "already_running", now());
    return { job, status: "already_running", exitCode: 1 };
  }
  const guardsDir = join(o.guardsBase, `factory-job-${job.id}`);
  let exitCode = 1;
  try {
    pinGuards(o.factoryRoot, guardsDir, { home }, {});
    const spec = jobSpec(
      job,
      {
        home: backend.share(home),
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
    try {
      backend.fetch(home);
    } catch (e) {
      console.error(`job ${job.id}: results not fetched back: ${(e as Error).message}`);
    }
    releaseContainerClaim(home, job.issue);
  }
  const entry = readLedger(home)
    .filter((e) => e.issue === job.issue)
    .at(-1);
  const status = exitCode === 0 ? "done" : entry && entry.status !== "done" ? entry.status : "failed";
  finishJob(db, job.id, status, now(), entry?.costUsd);
  return { job, status, exitCode };
}
