// The job queue in the state database (src/state/db.ts) and the scheduler that picks the next job.
// Rules: higher priority first; never two jobs on the same repository at once (each job works a checkout and may
// start the project's containers: one per repository keeps them apart); among equal priority, fair share across
// products: the project with the fewest running jobs, then the fewest started in the last day, then the oldest.
import type { DatabaseSync } from "node:sqlite";

export interface QueuedJob {
  id: number;
  project: string;
  repo: string;
  issue: number;
  priority: number;
  enqueued_at: string;
}

export type StartedJob = QueuedJob & { started_at: string };

/** A job in the queue or with a worker. */
export interface ListedJob extends QueuedJob {
  status: string;
  worker: string | null;
  /** Its latest start. */
  started_at: string | null;
}

export interface RunningJob {
  project: string;
  repo: string;
}

/** The job to start next, or undefined when every queued job's repository is busy. */
export function pickNext(
  queued: QueuedJob[],
  running: RunningJob[],
  startedRecently: Record<string, number> = {},
): QueuedJob | undefined {
  const busy = new Set(running.map((r) => r.repo.toLowerCase()));
  const load = (p: string) => running.filter((r) => r.project === p).length;
  return queued
    .filter((j) => !busy.has(j.repo.toLowerCase()))
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        load(a.project) - load(b.project) ||
        (startedRecently[a.project] ?? 0) - (startedRecently[b.project] ?? 0) ||
        a.enqueued_at.localeCompare(b.enqueued_at) ||
        a.id - b.id,
    )[0];
}

/** Queues an issue and returns the job's id. An issue that is queued or running already keeps its one job. */
export function enqueue(
  db: DatabaseSync,
  job: { project: string; repo: string; issue: number; priority?: number },
  now: Date,
): number {
  const open = "FROM jobs WHERE project = ? AND issue = ? AND status IN ('queued', 'running')";
  const r = db
    .prepare(
      `INSERT INTO jobs (project, repo, issue, priority, status, enqueued_at)
       SELECT ?, ?, ?, ?, 'queued', ? WHERE NOT EXISTS (SELECT 1 ${open})`,
    )
    .run(job.project, job.repo, job.issue, job.priority ?? 0, now.toISOString(), job.project, job.issue);
  if (r.changes) return Number(r.lastInsertRowid);
  return (db.prepare(`SELECT id ${open}`).get(job.project, job.issue) as { id: number }).id;
}

/** Queued and running jobs, next first. */
export function listQueue(db: DatabaseSync): ListedJob[] {
  return db
    .prepare(
      "SELECT id, project, repo, issue, priority, status, worker, enqueued_at, started_at FROM jobs WHERE status IN ('queued', 'running') ORDER BY status DESC, priority DESC, enqueued_at, id",
    )
    .all() as unknown as ListedJob[];
}

/**
 * Atomically picks the next job and marks it running on `worker`; undefined when nothing can start. Jobs that are not
 * `ready` keep their place and hold up no other.
 */
export function claimNext(
  db: DatabaseSync,
  worker: string,
  now: Date,
  ready: (job: QueuedJob) => boolean = () => true,
): StartedJob | undefined {
  db.exec("BEGIN IMMEDIATE");
  try {
    const all = listQueue(db);
    const since = new Date(now.getTime() - 86_400_000).toISOString();
    const recent = Object.fromEntries(
      (
        db
          .prepare("SELECT project, count(*) AS n FROM jobs WHERE started_at >= ? GROUP BY project")
          .all(since) as { project: string; n: number }[]
      ).map((r) => [r.project, r.n]),
    );
    const next = pickNext(
      all.filter((j) => j.status === "queued" && ready(j)),
      all.filter((j) => j.status === "running"),
      recent,
    );
    if (next)
      db.prepare("UPDATE jobs SET status = 'running', worker = ?, started_at = ? WHERE id = ?").run(
        worker,
        now.toISOString(),
        next.id,
      );
    db.exec("COMMIT");
    return next && { ...next, started_at: now.toISOString() };
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/** Gives a running job to another worker; false when `from` does not have it any more. */
export function takeOver(db: DatabaseSync, id: number, from: string, worker: string): boolean {
  const r = db
    .prepare("UPDATE jobs SET worker = ? WHERE id = ? AND status = 'running' AND worker = ?")
    .run(worker, id, from);
  return Number(r.changes) > 0;
}

/** Marks a running job finished (`done` or `failed`, or the job's own status); its cost comes on top of `requeueJob`'s. */
export function finishJob(db: DatabaseSync, id: number, status: string, now: Date, costUsd?: number): void {
  db.prepare(
    "UPDATE jobs SET status = ?, finished_at = ?, cost_usd = coalesce(cost_usd + ?, ?, cost_usd) WHERE id = ?",
  ).run(status, now.toISOString(), costUsd ?? null, costUsd ?? null, id);
}

/**
 * Puts a running job back into the queue, at its old place, with all it has spent so far. False when it does not run
 * any more: it was taken out of the queue.
 */
export function requeueJob(db: DatabaseSync, id: number, spentUsd?: number): boolean {
  const r = db
    .prepare(
      "UPDATE jobs SET status = 'queued', worker = NULL, cost_usd = coalesce(?, cost_usd) WHERE id = ? AND status = 'running'",
    )
    .run(spentUsd ?? null, id);
  return Number(r.changes) > 0;
}

/** Ends a queued or running job as `stopped`. False when it is not as it was listed any more. */
export function removeJob(db: DatabaseSync, job: ListedJob, now: Date): boolean {
  const r = db
    .prepare(
      "UPDATE jobs SET status = 'stopped', finished_at = ? WHERE id = ? AND status = ? AND worker IS ?",
    )
    .run(now.toISOString(), job.id, job.status, job.worker);
  return Number(r.changes) > 0;
}

/**
 * Ends what is queued for the issue of job `id` with `status`. False when nothing was, e.g. because a worker has just
 * taken it.
 */
export function dropQueued(db: DatabaseSync, id: number, status: string, now: Date): boolean {
  const r = db
    .prepare(
      `UPDATE jobs SET status = ?, finished_at = ? WHERE status = 'queued'
       AND (project, issue) = (SELECT project, issue FROM jobs WHERE id = ?)`,
    )
    .run(status, now.toISOString(), id);
  return Number(r.changes) > 0;
}
