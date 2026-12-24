import { describe, expect, it } from "vitest";
import { openState } from "../state/db.js";
import {
  claimNext,
  dropQueued,
  enqueue,
  finishJob,
  listQueue,
  pickNext,
  requeueJob,
  takeOver,
  type QueuedJob,
} from "./queue.js";
import { fifo, simulate } from "./simulate.js";

const job = (id: number, project: string, priority = 0, at = `t${id}`): QueuedJob => ({
  id,
  project,
  repo: `me/${project}`,
  issue: id,
  priority,
  enqueued_at: at,
});

describe("pickNext", () => {
  it("never starts a second job on a busy repository", () => {
    expect(pickNext([job(1, "a", 2)], [{ project: "a", repo: "ME/a" }])).toBeUndefined();
  });

  it("takes the highest priority, then the least loaded product, then the oldest", () => {
    expect(pickNext([job(1, "a"), job(2, "b", 1)], [])?.id).toBe(2);
    expect(pickNext([job(1, "a"), job(2, "b")], [{ project: "a", repo: "me/a-web" }])?.id).toBe(2);
    expect(pickNext([job(1, "a"), job(2, "b")], [], { a: 3 })?.id).toBe(2);
    expect(pickNext([job(2, "b", 0, "t2"), job(1, "a", 0, "t1")], [])?.id).toBe(1);
  });
});

describe("queue in the state database", () => {
  it("claims jobs one repository at a time and frees the repository when a job ends", () => {
    const db = openState(":memory:");
    const now = new Date("2026-01-01T00:00:00Z");
    const a1 = enqueue(db, { project: "a", repo: "me/a", issue: 1 }, now);
    enqueue(db, { project: "a", repo: "me/a", issue: 2 }, now);
    const b = enqueue(db, { project: "b", repo: "me/b", issue: 3, priority: 1 }, now);
    expect(claimNext(db, "w1", now)?.id).toBe(b);
    expect(claimNext(db, "w2", now)?.id).toBe(a1);
    expect(claimNext(db, "w3", now)).toBeUndefined();
    finishJob(db, a1, "done", now, 1.2);
    expect(claimNext(db, "w3", now)?.issue).toBe(2);
    expect(listQueue(db).map((j) => j.status)).toEqual(["running", "running"]);
  });

  it("passes over a job that is not ready, and gives a requeued one its old place", () => {
    const db = openState(":memory:");
    const now = new Date("2026-01-01T00:00:00Z");
    const first = enqueue(db, { project: "a", repo: "me/a", issue: 1 }, now);
    const second = enqueue(db, { project: "a", repo: "me/a", issue: 2 }, now);
    expect(claimNext(db, "w", now)?.id).toBe(first);
    requeueJob(db, first);
    expect(listQueue(db).map((j) => [j.id, j.status, j.worker])).toEqual([
      [first, "queued", null],
      [second, "queued", null],
    ]);
    expect(claimNext(db, "w", now, (j) => j.id !== first)?.id).toBe(second);
    finishJob(db, second, "done", now);
    expect(claimNext(db, "w", now)?.id).toBe(first);
  });

  it("keeps one job for an issue that is queued or running, and takes it again after its end", () => {
    const db = openState(":memory:");
    const now = new Date("2026-01-01T00:00:00Z");
    const add = (project: string) => enqueue(db, { project, repo: "me/a", issue: 1 }, now);
    const first = add("a");
    expect(add("a")).toBe(first);
    claimNext(db, "w", now);
    expect(add("a")).toBe(first);
    expect(add("b")).not.toBe(first);
    expect(listQueue(db)).toHaveLength(2);
    finishJob(db, first, "done", now);
    expect(add("a")).not.toBe(first);
  });

  it("gives a running job to one other worker only", () => {
    const db = openState(":memory:");
    const now = new Date("2026-01-01T00:00:00Z");
    const id = enqueue(db, { project: "a", repo: "me/a", issue: 1 }, now);
    expect(takeOver(db, id, "w1", "w2")).toBe(false);
    claimNext(db, "w1", now);
    expect(takeOver(db, id, "w1", "w2")).toBe(true);
    expect(takeOver(db, id, "w1", "w3")).toBe(false);
    expect(listQueue(db)[0]).toMatchObject({
      status: "running",
      worker: "w2",
      started_at: now.toISOString(),
    });
  });

  it("drops what is queued for an issue, not a job that runs or another issue", () => {
    const db = openState(":memory:");
    const now = new Date("2026-01-01T00:00:00Z");
    const id = enqueue(db, { project: "a", repo: "me/a", issue: 1 }, now);
    const other = enqueue(db, { project: "a", repo: "me/a", issue: 2 }, now);
    expect(dropQueued(db, id, "stopped", now)).toBe(true);
    expect(listQueue(db).map((j) => j.id)).toEqual([other]);
    claimNext(db, "w", now);
    expect(dropQueued(db, other, "stopped", now)).toBe(false);
    expect(listQueue(db).map((j) => j.status)).toEqual(["running"]);
  });
});

describe("simulation", () => {
  const cfg = { products: 100, busyProducts: 10, workers: 4, seed: 42 };

  it("never runs two jobs on one repository and serves urgent jobs and small products first", () => {
    const s = simulate(cfg);
    const f = simulate(cfg, fifo);
    expect(s.maxPerRepo).toBe(1);
    expect(f.maxPerRepo).toBe(1);
    expect(s.wait[2]!.mean).toBeLessThan(f.wait[2]!.mean);
    expect(s.waitOthers).toBeLessThan(f.waitOthers);
  });
});
