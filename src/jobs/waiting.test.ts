import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { RUN_MARKER } from "../watchdog/watchdog.js";
import {
  abandoned,
  clearWaiting,
  readWaiting,
  runningJob,
  stoppedByLimit,
  untilReset,
  waitForJob,
  writeWaiting,
  type WaitingJob,
} from "./waiting.js";

const now = new Date("2026-12-18T10:00:00Z");
const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "waiting-"));
});
const job = (over: Partial<WaitingJob> = {}): WaitingJob => ({
  issue: 42,
  root: home,
  until: later(60),
  started: true,
  attempts: 0,
  spentUsd: 0,
  ...over,
});

describe("stoppedByLimit", () => {
  const event = (info: object) => JSON.stringify({ type: "rate_limit_event", rate_limit_info: info });
  const at = now.getTime() / 1000 + 3600;

  it("reads the reset time from the run's own event", () => {
    const out = [
      event({ status: "allowed_warning", resetsAt: at }),
      event({ status: "rejected", resetsAt: at }),
    ];
    expect(stoppedByLimit(out.join("\n"), "", now)?.toISOString()).toBe(later(62));
  });

  it("reads it from the words when there is no event", () => {
    const until = stoppedByLimit("", "You've hit your session limit · resets 11:59pm (Europe/Vienna)", now)!;
    expect([until.getHours(), until.getMinutes()]).toEqual([0, 1]);
    expect(stoppedByLimit("", "5-hour limit reached", now)?.toISOString()).toBe(later(30));
  });

  it("leaves every other failure to the retries", () => {
    expect(stoppedByLimit(event({ status: "allowed", resetsAt: at }), "API Error: 500", now)).toBeUndefined();
    expect(stoppedByLimit("", "API Error: 429 Too many requests", now)).toBeUndefined();
    expect(stoppedByLimit("not json", "", now)).toBeUndefined();
  });

  it("looks again in half an hour when the time is over or unknown", () => {
    expect(stoppedByLimit(event({ status: "rejected", resetsAt: 1 }), "", now)?.toISOString()).toBe(
      later(30),
    );
    expect(untilReset([{ label: "a", percent: 100 }], now).toISOString()).toBe(later(30));
  });
});

describe("waitForJob", () => {
  const run = async (starts: (job: WaitingJob, count: number) => void, onSleep = (_: number) => {}) => {
    let clock = now.getTime();
    const started: string[] = [];
    await waitForJob(home, 42, {
      pid: 7,
      now: () => new Date(clock),
      sleep: (ms) => {
        expect(ms).toBeLessThanOrEqual(5 * 60_000);
        clock += ms;
        onSleep(clock);
        return Promise.resolve();
      },
      run: (j) => {
        started.push(new Date(clock).toISOString());
        starts(j, started.length);
      },
    });
    return started;
  };

  it("starts the job once, at its time", async () => {
    writeWaiting(home, job());
    expect(await run(() => clearWaiting(home, 42))).toEqual([later(60)]);
  });

  it("waits on when the limit is still there, and tries later when the start failed", async () => {
    writeWaiting(home, job());
    const started = await run((j, count) => {
      if (count === 1) writeWaiting(home, { ...j, until: later(120) });
      if (count === 3) clearWaiting(home, 42);
    });
    expect(started).toEqual([later(60), later(120), later(150)]);
  });

  it("ends without a start when the job was started by hand or stopped, or another process waits", async () => {
    writeWaiting(home, job());
    expect(
      await run(
        () => {},
        (t) => t > now.getTime() + 60_000 && clearWaiting(home, 42),
      ),
    ).toEqual([]);
    writeWaiting(home, job());
    expect(
      await run(
        () => {},
        () => writeWaiting(home, job({ pid: 8 })),
      ),
    ).toEqual([]);
    expect(readWaiting(home, 42)?.pid).toBe(8);
  });
});

describe("after a restart of the computer", () => {
  it("finds the jobs nobody waits for", () => {
    const issues = (alive: boolean) => abandoned(home, now, () => alive).map((w) => w.issue);
    expect(issues(true)).toEqual([]);
    writeWaiting(home, job({ pid: 7, seen: now.toISOString() }));
    writeFileSync(join(home, "state", "waiting", "42.log"), "");
    expect(issues(true)).toEqual([]);
    expect(issues(false)).toEqual([42]);
    // The number belongs to another program now.
    writeWaiting(home, job({ pid: 7, seen: later(-60) }));
    expect(issues(true)).toEqual([42]);
  });

  it("goes on when the next session starts", { timeout: 60_000 }, async () => {
    const homes = mkdtempSync(join(tmpdir(), "homes-"));
    const project = join(homes, "p", "checkout");
    spawnSync("git", ["init", "-q", project]);
    const own = join(homes, "p");
    writeFileSync(join(own, "activation.yml"), readFileSync("factory/activation.yml", "utf8"));
    writeWaiting(own, job({ root: project, until: later(-1), pid: 1, seen: later(-600) }));
    const env = {
      PATH: process.env.PATH,
      HOME: homes,
      FACTORY_HOMES: homes,
      FACTORY_HOME: own,
      FACTORY_WEEKLY_DIR: join(homes, "weekly"),
    };
    // The kickoff is open here, so the job ends right after its start and no longer waits.
    spawnSync(
      process.execPath,
      [resolve("factory/bin/factory.mjs"), "--project", project, "session-listen"],
      { env },
    );
    const log = join(own, "state", "waiting", "42.log");
    for (let i = 0; i < 100 && !(existsSync(log) && /Job #42/.test(readFileSync(log, "utf8"))); i++)
      await new Promise((done) => setTimeout(done, 200));
    expect(readFileSync(log, "utf8")).toContain("Job #42 not started: the kickoff is not complete");
    expect(readWaiting(own, 42)).toBeUndefined();
  });
});

describe("factory wait-job --stop", () => {
  it("ends the wait", { timeout: 30_000 }, () => {
    writeFileSync(join(home, "activation.yml"), "");
    writeWaiting(home, job());
    const stop = () =>
      spawnSync(
        process.execPath,
        [resolve("factory/bin/factory.mjs"), "--project", home, "wait-job", "42", "--stop"],
        { encoding: "utf8", env: { ...process.env, FACTORY_HOME: home } },
      ).stdout;
    expect(JSON.parse(stop())).toEqual({ issue: 42, status: "stopped" });
    expect(readWaiting(home, 42)).toBeUndefined();
    expect(JSON.parse(stop())).toEqual({ issue: 42, status: "not_waiting" });
  });
});

describe("runningJob", () => {
  it("sees another live run of the same issue", () => {
    const dir = join(home, "runs", "42-1");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, RUN_MARKER), JSON.stringify({ pid: 7, issue: 42, attempt: 1 }));
    expect(runningJob(home, 42, () => true)).toBe(true);
    expect(runningJob(home, 42, () => false)).toBe(false);
    expect(runningJob(home, 41, () => true)).toBe(false);
  });
});
