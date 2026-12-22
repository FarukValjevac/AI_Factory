// A worker: takes the next job from the queue, runs it in a container on its backend, records the outcome.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { home as homePaths } from "../projects/home.js";
import { claimNext, finishJob, type QueuedJob } from "../queue/queue.js";
import { readLedger } from "../jobs/job.js";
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

/** Where the project's factory home is mounted inside the container. */
export const CONTAINER_HOME = "/home/node/factory-home";

/** The container for one queued job: clones the repository into /work and runs the issue headless. */
export function jobSpec(job: QueuedJob, homeThere: string, image = RUNNER_IMAGE): JobSpec {
  return {
    name: `factory-job-${job.id}`,
    image,
    env: [...JOB_SECRETS, `FACTORY_HOME=${CONTAINER_HOME}`, "FACTORY_HEADLESS=1"],
    mounts: [{ source: homeThere, target: CONTAINER_HOME }],
    command: ["factory-job", job.repo, String(job.issue)],
  };
}

export interface WorkResult {
  job: QueuedJob;
  status: string;
  exitCode: number;
}

/**
 * Runs the next job that may start, if any. `homeOf` gives a project's factory home on this machine; it is shared
 * with the backend before the job and fetched back after, then the job's last ledger entry gives its cost.
 */
export function workOne(
  db: DatabaseSync,
  backend: Backend,
  worker: string,
  homeOf: (project: string) => string,
  image?: string,
  now: () => Date = () => new Date(),
): WorkResult | undefined {
  const job = claimNext(db, worker, now());
  if (!job) return undefined;
  const home = homeOf(job.project);
  let exitCode = 1;
  try {
    const r = runInContainer(backend, jobSpec(job, backend.share(home), image));
    exitCode = r.exitCode;
    mkdirSync(homePaths.runs(home), { recursive: true });
    writeFileSync(join(homePaths.runs(home), `container-${job.id}.log`), r.logs);
  } catch (e) {
    console.error(`job ${job.id} (#${job.issue}): ${(e as Error).message}`);
  } finally {
    try {
      backend.fetch(home);
    } catch (e) {
      console.error(`job ${job.id}: results not fetched back: ${(e as Error).message}`);
    }
  }
  const entry = readLedger(home)
    .filter((e) => e.issue === job.issue)
    .at(-1);
  const status = exitCode === 0 ? "done" : entry && entry.status !== "done" ? entry.status : "failed";
  finishJob(db, job.id, status, now(), entry?.costUsd);
  return { job, status, exitCode };
}
