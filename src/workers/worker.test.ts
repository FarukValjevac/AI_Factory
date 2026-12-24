import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claimIssue } from "../jobs/waiting.js";
import { enqueue, listQueue } from "../queue/queue.js";
import { openState } from "../state/db.js";
import { localBackend, runArgs, type Backend } from "./backend.js";
import { jobSpec, workOne } from "./worker.js";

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
    expect(readFileSync(join(home, "runs", "container-1.log"), "utf8")).toBe("job log\n");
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

  it("frees the issue after a container that was killed, and starts none while a process here works on it", () => {
    const { db, home } = setup();
    const claim = join(home, "state", "running", "7");
    const killed: Backend = {
      ...localBackend(),
      share: (d) => {
        // As the container leaves it: process 1, its id as the host name.
        mkdirSync(dirname(claim), { recursive: true });
        writeFileSync(claim, "1 0a1b2c3d4e5f");
        return d;
      },
    };
    workOne(db, killed, opts(home));
    expect(claimIssue(home, 7)).toBe(true);
    const before = calls().length;
    enqueue(db, { project: "app", repo: "me/app", issue: 7 }, new Date());
    expect(workOne(db, killed, opts(home))).toMatchObject({ status: "already_running" });
    expect(calls()).toHaveLength(before);
    expect(readFileSync(claim, "utf8")).toMatch(new RegExp(`^${process.pid} `));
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
<<<<<<< HEAD
    expect(runArgs(jobSpec(job, there, "i", true, true))).toContain("FACTORY_ATTRIBUTION=off");
    expect(runArgs(jobSpec(job, there, "i", true, false)).join(" ")).not.toContain("FACTORY_ATTRIBUTION");
=======
    expect(runArgs(jobSpec(job, there, "i", true, "off"))).toContain("FACTORY_ATTRIBUTION=off");
    expect(runArgs(jobSpec(job, there, "i", true, "")).join(" ")).not.toContain("FACTORY_ATTRIBUTION");
>>>>>>> 563-owner-defaults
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
