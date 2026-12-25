import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  claimIssue,
  clearWaiting,
  MAX_FAILED_STARTS,
  readWaiting,
  releaseIssue,
  runningJob,
  writeWaiting,
  type WaitingJob,
} from "../jobs/waiting.js";
import { claimNext, dropQueued, enqueue, listQueue, removeJob } from "../queue/queue.js";
import { openState } from "../state/db.js";
import { localBackend, runArgs, type Backend } from "./backend.js";
import { jobSpec, MAX_LOST_STARTS, workerName, workOne } from "./worker.js";

// A stub docker on PATH: records each call's arguments, `wait` prints $STUB_EXIT, `run` fails when $STUB_RUN_FAIL.
let dir: string;
const path = process.env.PATH;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "worker-"));
  mkdirSync(join(dir, "bin"));
  writeFileSync(
    join(dir, "bin", "docker"),
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> "${join(dir, "calls")}"`,
      'if [ "$1" = run ] && [ -n "$STUB_RUN_FAIL" ]; then echo "no such image" >&2; exit 1; fi',
      'if [ "$1" = wait ]; then echo "${STUB_EXIT:-0}"; fi',
      'if [ "$1" = logs ]; then echo "job log"; fi',
      "exit 0",
    ].join("\n"),
  );
  chmodSync(join(dir, "bin", "docker"), 0o755);
  process.env.PATH = `${join(dir, "bin")}:${path}`;
});
afterEach(() => {
  process.env.PATH = path;
  delete process.env.STUB_EXIT;
  delete process.env.STUB_RUN_FAIL;
});

const opts = (home: string) => ({
  worker: "w1",
  homeOf: () => home,
  factoryRoot: join(dir, "factory"),
  guardsBase: join(dir, "guards"),
});

const calls = () => readFileSync(join(dir, "calls"), "utf8").trim().split("\n");

function setup() {
  const db = openState(":memory:");
  const home = join(dir, "home");
  mkdirSync(join(home, "runs"), { recursive: true });
  writeFileSync(join(home, "decisions.yml"), "policy: strict\n");
  mkdirSync(join(dir, "factory", ".claude", "hooks"), { recursive: true });
  writeFileSync(join(dir, "factory", ".claude", "hooks", "guard-main.mjs"), "process.exit(2);\n");
  enqueue(db, { project: "app", repo: "me/app", issue: 7 }, new Date());
  return { db, home };
}

describe("local Docker worker", () => {
  it("runs the job in a container, records its cost, and removes the container and its volume", () => {
    const { db, home } = setup();
    writeFileSync(
      join(home, "runs", "ledger.jsonl"),
      JSON.stringify({ day: "2026-01-01", issue: 7, costUsd: 2.5, status: "done" }) + "\n",
    );
    const r = workOne(db, localBackend(), opts(home));
    expect(r?.status).toBe("done");
    expect(r?.log).toMatch(/runs\/container-1-\d{8}T\d{6}Z\.log$/);
    expect(readFileSync(r!.log, "utf8")).toBe("job log\n");
    const c = calls();
    expect(c[0]).toMatch(/^run --detach --name factory-job-1 /);
    expect(c[0]).toContain(`--mount type=bind,source=${home},target=/home/node/factory-home`);
    expect(c[0]).toContain("--env GH_TOKEN --env");
    expect(c[0]).toMatch(/ai-factory-runner factory-job me\/app 7$/);
    expect(c.slice(1)).toEqual([
      "wait factory-job-1",
      "logs factory-job-1",
      "rm --force --volumes factory-job-1",
      "volume rm --force factory-job-1-work",
    ]);
    expect(db.prepare("SELECT status, cost_usd FROM jobs").get()).toEqual({ status: "done", cost_usd: 2.5 });
    expect(workOne(db, localBackend(), opts(home))).toBeUndefined();
  });

  it("mounts the job's guards read-only: pinned hooks and policy, outside the writable home", () => {
    const { db, home } = setup();
    workOne(db, localBackend(), opts(home));
    const run = calls()[0]!;
    const pinned = join(dir, "guards", "factory-job-1", "pinned-guards");
    expect(run).toContain(`--mount type=bind,source=${pinned},target=/guards,readonly`);
    expect(run).toContain(
      `--mount type=bind,source=${home}/decisions.yml,target=/home/node/factory-home/decisions.yml,readonly`,
    );
    expect(run).not.toContain("activation.yml"); // only files that exist are mounted
    expect(run).toContain("--env FACTORY_GUARDS=/guards");
    expect(existsSync(join(dir, "guards", "factory-job-1"))).toBe(false); // removed after the job
  });

  it("cleans up and marks the job failed when the container cannot start or exits non-zero", () => {
    const { db, home } = setup();
    process.env.STUB_RUN_FAIL = "1";
    expect(workOne(db, localBackend(), opts(home))?.status).toBe("failed");
    expect(calls().slice(-2)).toEqual([
      "rm --force --volumes factory-job-1",
      "volume rm --force factory-job-1-work",
    ]);
    delete process.env.STUB_RUN_FAIL;
    process.env.STUB_EXIT = "4";
    enqueue(db, { project: "app", repo: "me/app", issue: 8 }, new Date());
    expect(workOne(db, localBackend(), opts(home))).toMatchObject({ status: "failed", exitCode: 4 });
    expect(listQueue(db)).toEqual([]);
  });

  it("starts no container while a process here works on the issue", () => {
    const { db, home } = setup();
    expect(claimIssue(home, 7)).toBe(true);
    expect(workOne(db, localBackend(), opts(home))).toMatchObject({ status: "already_running" });
    expect(existsSync(join(dir, "calls"))).toBe(false);
    expect(runningJob(home, 7)).toBe(true);
    expect(listQueue(db)).toEqual([]);
  });

  it("tells a job that Telegram is switched off, with the value SSH needs", () => {
    const job = { id: 1, project: "a", repo: "me/a", issue: 1, priority: 0, enqueued_at: "" };
    const there = { home: "/h", guards: "/g", policy: [] };
    expect(runArgs(jobSpec(job, there, "i", true))).toContain("FACTORY_TELEGRAM=off");
    expect(runArgs(jobSpec(job, there, "i", false)).join(" ")).not.toContain("FACTORY_TELEGRAM=");
  });

  it("tells a job that attribution is switched off", () => {
    const job = { id: 1, project: "a", repo: "me/a", issue: 1, priority: 0, enqueued_at: "" };
    const there = { home: "/h", guards: "/g", policy: [] };
    expect(runArgs(jobSpec(job, there, "i", true, true))).toContain("FACTORY_ATTRIBUTION=off");
    expect(runArgs(jobSpec(job, there, "i", true, false)).join(" ")).not.toContain("FACTORY_ATTRIBUTION");
  });

  it("passes secrets by name only and refuses mount paths docker would misread", () => {
    const spec = jobSpec(
      { id: 1, project: "a", repo: "me/a", issue: 1, priority: 0, enqueued_at: "" },
      {
        home: "/h",
        guards: "/g",
        policy: [],
      },
    );
    expect(runArgs(spec).filter((a) => a.startsWith("GH_TOKEN"))).toEqual(["GH_TOKEN"]);
    expect(() => runArgs({ ...spec, mounts: [{ source: "/a,b", target: "/x" }] })).toThrow(/mount path/);
  });
});

describe("the worker holds the issue", () => {
  /** A server: the home is a copy there, and the container sees only that. */
  const server = (
    inContainer: (home: string) => number,
    seen: (step: string) => void = () => {},
  ): Backend => {
    const there = join(dir, "server");
    return {
      name: "server",
      share: (d) => {
        seen("share");
        rmSync(there, { recursive: true, force: true });
        cpSync(d, there, { recursive: true });
        return there;
      },
      docker: (args) => {
        seen(args[0]!);
        const stdout = args[0] === "wait" ? String(inContainer(there)) : "";
        return { status: 0, stdout, stderr: "" };
      },
      fetch: () => seen("fetch"),
    };
  };

  it("from before the container starts until its results are back, also on a server", () => {
    const { db, home } = setup();
    const held: [string, boolean][] = [];
    const backend = server(
      () => 0,
      (step) => held.push([step, runningJob(home, 7)]),
    );
    expect(workOne(db, backend, opts(home))?.status).toBe("done");
    expect(held.map(([step]) => step)).toEqual([
      "share",
      "share",
      "run",
      "wait",
      "logs",
      "fetch",
      "rm",
      "volume",
    ]);
    expect(held.every(([, running]) => running)).toBe(true);
    expect(runningJob(home, 7)).toBe(false);
  });

  it("tells the container so, and gives the issue back after an error", () => {
    const { db, home } = setup();
    process.env.STUB_RUN_FAIL = "1";
    workOne(db, localBackend(), opts(home));
    expect(calls()[0]).toContain("--env FACTORY_QUEUE_JOB=1 ");
    expect(claimIssue(home, 7)).toBe(true);
  });
});

describe("a queued job that a usage limit stopped", () => {
  const start = Date.parse("2026-01-01T10:00:00Z");
  const at = (minutes: number) => new Date(start + minutes * 60_000);

  /** Works the queue with a container that does `job` with the home; the clock is `minutes` after the start. */
  const worker = (db: ReturnType<typeof openState>, home: string) => {
    const runs: number[] = [];
    return {
      runs,
      work: (minutes: number, job: () => number, over: Partial<Backend> = {}) =>
        workOne(
          db,
          {
            name: "stub",
            share: (d) => d,
            fetch: () => undefined,
            docker: (args) => {
              if (args[0] === "run") runs.push(Number(args.at(-1)));
              return { status: 0, stdout: args[0] === "wait" ? String(job()) : "", stderr: "" };
            },
            ...over,
          },
          { ...opts(home), now: () => at(minutes) },
        ),
    };
  };
  const waiting = (over: Partial<WaitingJob> = {}): WaitingJob => ({
    issue: 7,
    root: "/work/repo",
    until: at(60).toISOString(),
    started: true,
    attempts: 1,
    spentUsd: 2,
    queue: 1,
    ...over,
  });
  const ledger = (home: string, status: string, costUsd: number) =>
    writeFileSync(
      join(home, "runs", "ledger.jsonl"),
      JSON.stringify({ day: "2026-01-01", issue: 7, costUsd, status }) + "\n",
      { flag: "a" },
    );
  const rows = (db: ReturnType<typeof openState>) =>
    db.prepare("SELECT issue, status, cost_usd AS cost FROM jobs ORDER BY id").all();

  it("goes back into the queue, lets others run, and starts after the reset with what it had used", () => {
    const { db, home } = setup();
    const { runs, work } = worker(db, home);
    const stopped = () => {
      ledger(home, "waiting_usage", 2);
      writeWaiting(home, waiting());
      return 1;
    };
    expect(work(0, stopped)).toMatchObject({ status: "waiting_usage" });
    expect(rows(db)).toEqual([{ issue: 7, status: "queued", cost: 2 }]);
    expect(work(1, () => 0)).toBeUndefined();
    enqueue(db, { project: "app", repo: "me/app", issue: 8 }, at(1));
    expect(work(59, () => 0)).toMatchObject({ job: { issue: 8 }, status: "done" });

    let had: WaitingJob | undefined;
    const goesOn = () => {
      had = readWaiting(home, 7);
      rmSync(join(home, "state", "waiting", "7.json"));
      ledger(home, "done", 3);
      return 0;
    };
    expect(work(60, goesOn)).toMatchObject({ job: { id: 1 }, status: "done" });
    expect(had).toMatchObject({ started: true, attempts: 1, spentUsd: 2 });
    expect(runs).toEqual([7, 8, 7]);
    expect(rows(db)[0]).toEqual({ issue: 7, status: "done", cost: 5 });
    expect(work(120, () => 0)).toBeUndefined();
  });

  it("tries again later when it could not start, and gives up after a day", () => {
    const { db, home } = setup();
    const { work } = worker(db, home);
    writeWaiting(home, waiting());
    expect(work(60, () => 1)).toMatchObject({ status: "waiting_usage" });
    expect(readWaiting(home, 7)).toMatchObject({ until: at(90).toISOString(), attempts: 1, spentUsd: 2 });
    expect(work(89, () => 1)).toBeUndefined();
    writeWaiting(home, waiting({ failedStarts: MAX_FAILED_STARTS - 1 }));
    expect(work(90, () => 1)).toMatchObject({ status: "failed", gaveUp: true });
    expect(readWaiting(home, 7)).toBeUndefined();
    expect(listQueue(db)).toEqual([]);
  });

  it("does not go on when its results are lost: nobody knows what it spent", () => {
    const { db, home } = setup();
    writeWaiting(home, waiting());
    const noNetwork = () => {
      throw new Error("rsync failed");
    };
    expect(worker(db, home).work(60, () => 1, { fetch: noNetwork })).toMatchObject({
      status: "failed",
      gaveUp: true,
    });
    expect(readWaiting(home, 7)).toBeUndefined();
  });

  it("fetches nothing when the home never reached the server, and tries later", () => {
    const { db, home } = setup();
    writeWaiting(home, waiting());
    const fetched: string[] = [];
    const r = worker(db, home).work(60, () => 1, {
      share: () => {
        throw new Error("no network");
      },
      fetch: (d) => void fetched.push(d),
    });
    expect(r).toMatchObject({ status: "waiting_usage" });
    expect(fetched).toEqual([]);
  });

  it("stays in the queue when a start by hand takes the issue at the moment the worker picks the job", () => {
    const { db, home } = setup();
    writeWaiting(home, waiting());
    const picked = () => listQueue(db)[0]?.status === "running";
    const homeOf = () => (picked() && claimIssue(home, 7), home);
    const r = workOne(db, localBackend(), { ...opts(home), homeOf, now: () => at(60) });
    expect(r).toMatchObject({ status: "already_running" });
    expect(existsSync(join(dir, "calls"))).toBe(false);
    expect(listQueue(db)).toMatchObject([{ issue: 7, status: "queued", worker: null }]);
  });

  it("does not come back into the queue when it was removed while it ran", () => {
    const { db, home } = setup();
    const removed = () => {
      expect(removeJob(db, listQueue(db)[0]!, at(0))).toBe(true);
      writeWaiting(home, waiting());
      return 1;
    };
    expect(worker(db, home).work(0, removed)).toMatchObject({ status: "failed", gaveUp: true });
    expect(listQueue(db)).toEqual([]);
    expect(readWaiting(home, 7)).toBeUndefined();
  });

  it("has a log from the moment its container has started", () => {
    const { db, home } = setup();
    let there: string[] = [];
    worker(db, home).work(0, () => ((there = readdirSync(join(home, "runs"))), 0));
    expect(there).toEqual(["container-1-20260101T100000Z.log"]);
  });

  it("keeps the output of each start", () => {
    const { db, home } = setup();
    const { work } = worker(db, home);
    const output = (text: string): Partial<Backend> => ({
      docker: (args) => ({
        status: 0,
        stdout: args[0] === "wait" ? "1" : args[0] === "logs" ? text : "",
        stderr: "",
      }),
    });
    const fetch = () => writeWaiting(home, waiting());
    work(0, () => 1, { ...output("before the reset"), fetch });
    work(60, () => 1, output("after the reset"));
    const logs = readdirSync(join(home, "runs")).sort();
    expect(logs).toEqual(["container-1-20260101T100000Z.log", "container-1-20260101T110000Z.log"]);
    expect(logs.map((f) => readFileSync(join(home, "runs", f), "utf8"))).toEqual([
      "before the reset",
      "after the reset",
    ]);
  });

  it("stays in the queue while a start by hand has not begun, and is gone once that took it", () => {
    const { db, home } = setup();
    const { runs, work } = worker(db, home);
    writeWaiting(home, waiting());
    claimIssue(home, 7);
    expect(work(60, () => 0)).toBeUndefined();
    expect(listQueue(db)).toHaveLength(1);
    dropQueued(db, 1, "started_by_hand", at(60));
    releaseIssue(home, 7);
    expect(work(61, () => 0)).toBeUndefined();
    expect(runs).toEqual([]);
  });
});

describe("a job whose worker was stopped", () => {
  const start = new Date();
  const soon = new Date(start.getTime() + 3_600_000).toISOString();
  const ended = () => spawnSync("true").pid;

  /** Job 1 as its worker left it; docker says `state` for the container ("" when it is gone). */
  const left = (state: string, exit = 1, name = "local", worker?: string) => {
    const { db, home } = setup();
    const did: string[] = [];
    const backend: Backend = {
      name,
      share: (d) => (did.push("share"), d),
      fetch: () => void did.push("fetch"),
      docker: (args) => {
        did.push(args[0]!);
        if (args[0] === "ps") return { status: state === "unreachable" ? 255 : 0, stdout: state, stderr: "" };
        return { status: 0, stdout: args[0] === "wait" ? String(exit) : "", stderr: "" };
      },
    };
    claimNext(db, worker ?? workerName(backend, ended()), start);
    const log = join(home, "runs", `container-1-${start.toISOString().replace(/[-:]|\.\d+/g, "")}.log`);
    const work = () => workOne(db, backend, { ...opts(home), worker: workerName(backend) });
    return { db, home, did, log, work };
  };
  const waits = (home: string, until: string) =>
    writeWaiting(home, { issue: 7, root: "/r", until, started: true, attempts: 1, spentUsd: 2, queue: 1 });
  const ledger = (home: string, status: string) =>
    writeFileSync(
      join(home, "runs", "ledger.jsonl"),
      JSON.stringify({ day: "2026-01-01", issue: 7, costUsd: 3, status }) + "\n",
    );

  it("is brought to its end by the next worker: the container is waited for, not started again", () => {
    const { db, home, did, log, work } = left("running\n", 0);
    ledger(home, "done");
    expect(work()).toMatchObject({ status: "done", log });
    expect(did).toEqual(["ps", "wait", "logs", "fetch", "rm", "volume"]);
    expect(existsSync(log)).toBe(true);
    expect(db.prepare("SELECT status, cost_usd FROM jobs").get()).toEqual({ status: "done", cost_usd: 3 });
    expect(runningJob(home, 7)).toBe(false);
  });

  it.each(["exited", ""])("goes back into the queue when it waits for the reset (container: %j)", (state) => {
    const { db, home, work } = left(state);
    waits(home, soon);
    expect(work()).toMatchObject({ status: "waiting_usage" });
    expect(listQueue(db)).toMatchObject([{ issue: 7, status: "queued" }]);
    expect(work()).toBeUndefined();
  });

  it("ends as the ledger says when the container is gone, and nothing is fetched", () => {
    const { home, did, log, work } = left("");
    ledger(home, "done");
    writeFileSync(log, "job log");
    expect(work()).toMatchObject({ status: "done" });
    expect(did).toEqual(["ps", "rm", "volume"]);
  });

  it.each(["", "created"])("starts again when its container never ran (%j)", (state) => {
    const { db, home, did, work } = left(state, 0);
    ledger(home, "done"); // an earlier job of this issue
    expect(work()).toMatchObject({ status: "queued" });
    expect(did).not.toContain("run");
    expect(listQueue(db)).toMatchObject([{ issue: 7, status: "queued", worker: null }]);
    expect(work()).toMatchObject({ status: "done" });
    expect(did).toContain("run");
  });

  it("fails when its worker is stopped before the container each time, and says so", () => {
    const { db, home, did, work } = left("");
    ledger(home, "done"); // an earlier job of this issue
    db.prepare("UPDATE jobs SET enqueued_at = ?").run(start.toISOString());
    for (let i = 1; i < MAX_LOST_STARTS; i++) {
      expect(work()).toMatchObject({ status: "queued" });
      const worker = workerName({ name: "local" } as Backend, ended());
      expect(claimNext(db, worker, new Date(start.getTime() + i * 1000))?.id).toBe(1);
    }
    expect(work()).toMatchObject({ status: "failed", gaveUp: true });
    expect(did).not.toContain("run");
    expect(db.prepare("SELECT status, cost_usd FROM jobs").get()).toEqual({
      status: "failed",
      cost_usd: null,
    });
  });

  it("does not run again when its container has run and is gone without its output", () => {
    const { log, work } = left("");
    writeFileSync(log, "");
    expect(work()).toMatchObject({ status: "failed" });
  });

  it("counts what it spent before the wait, though the container has ended the wait", () => {
    const { db, home, work } = left("exited");
    waits(home, soon);
    expect(work()).toMatchObject({ status: "waiting_usage" });
    clearWaiting(home, 7);
    claimNext(db, workerName({ name: "local" } as Backend, ended()), start);
    ledger(home, "failed");
    expect(work()).toMatchObject({ status: "failed" });
    expect(db.prepare("SELECT cost_usd FROM jobs").get()).toEqual({ cost_usd: 5 });
  });

  it("stays as it is while docker cannot be asked, and other jobs run", () => {
    const { db, home, work } = left("unreachable");
    enqueue(db, { project: "b", repo: "me/b", issue: 8 }, start);
    expect(work()).toMatchObject({ job: { issue: 8 } });
    expect(listQueue(db)).toMatchObject([{ issue: 7, status: "running" }]);
    expect(runningJob(home, 7)).toBe(false);
  });

  it("is left alone when its worker lives, ran elsewhere, or used another place for containers", () => {
    const local = { name: "local" } as Backend;
    for (const worker of [
      workerName(local, process.ppid),
      `another-${workerName(local, ended())}`,
      workerName({ name: "ssh:box" } as Backend, ended()),
    ]) {
      const { db, did, work } = left("exited", 0, "local", worker);
      expect(work()).toBeUndefined();
      expect(did).toEqual([]);
      expect(listQueue(db)).toMatchObject([{ status: "running", worker }]);
    }
    expect(left("exited", 0, "ssh:box").work()).toMatchObject({ status: "done" });
  });

  it("is taken over after a restart of the computer, also when another program has the worker's number", () => {
    const { db, work } = left("exited", 0, "local", workerName({ name: "local" } as Backend, process.ppid));
    db.prepare("UPDATE jobs SET started_at = '2020-01-01T00:00:00.000Z'").run();
    expect(work()).toMatchObject({ status: "done" });
  });
});
