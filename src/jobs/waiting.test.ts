import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { keepAwakeArgs } from "../power/keep-awake.js";
import { loadQuestions, recordAnswer } from "../kickoff/kickoff.js";
import { enqueue } from "../queue/queue.js";
import { openState } from "../state/db.js";
import {
  abandoned,
  claimIssue,
  clearWaiting,
  MAX_FAILED_STARTS,
  readWaiting,
  releaseIssue,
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
  const refused = JSON.stringify({ type: "assistant", error: "rate_limit" });
  const at = now.getTime() / 1000 + 3600;
  const stop = (lines: string[], summary = "") => {
    const s = stoppedByLimit(lines.join("\n"), summary, now);
    return s && [s.until.toISOString(), s.guess];
  };

  it("reads the reset time of the limit that was hit, not of one that is only near", () => {
    const lines = [
      event({ status: "allowed_warning", resetsAt: at, rateLimitType: "five_hour" }),
      event({ status: "rejected", resetsAt: at, rateLimitType: "five_hour" }),
      event({ status: "allowed_warning", resetsAt: at + 5 * 86_400, rateLimitType: "seven_day" }),
      refused,
    ];
    expect(stop(lines)).toEqual([later(62), false]);
  });

  it("reads it from the words when there is no event", () => {
    const words = "You've hit your session limit · resets 11:59pm (Europe/Vienna)";
    const { until, guess } = stoppedByLimit("", words, now)!;
    expect([until.getHours(), until.getMinutes(), guess]).toEqual([0, 1, false]);
  });

  it("looks again in half an hour when the time is over or unknown", () => {
    expect(stop([], "5-hour limit reached")).toEqual([later(30), true]);
    expect(stop([event({ status: "rejected", resetsAt: 1 }), refused])).toEqual([later(30), true]);
    expect(untilReset([{ label: "a", percent: 100 }], now).toISOString()).toBe(later(30));
  });

  it("leaves every other failure to the retries", () => {
    const rejected = event({ status: "rejected", resetsAt: at });
    expect(stop([event({ status: "allowed", resetsAt: at }), refused], "API Error: 500")).toBeUndefined();
    expect(stop([rejected, JSON.stringify({ type: "assistant" })], "API Error: 500")).toBeUndefined();
    expect(
      stop([event({ status: "rejected", resetsAt: at, isUsingOverage: true }), refused]),
    ).toBeUndefined();
    expect(stop([event({ status: "rejected", errorCode: "credits_required" }), refused])).toBeUndefined();
    expect(stop([], "You've hit your org's monthly usage limit")).toBeUndefined();
    expect(stop([rejected, refused], "You've hit your monthly spend limit")).toBeUndefined();
    expect(stop([refused], "API Error: 429 Too many requests")).toBeUndefined();
    expect(stop(["not json"])).toBeUndefined();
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
      giveUp: () => void started.push("gave up"),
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

  it("gives up after a day of starts that do not work", async () => {
    writeWaiting(home, job());
    const started = await run(() => {});
    expect(started).toHaveLength(MAX_FAILED_STARTS + 1);
    expect(started.at(-1)).toBe("gave up");
    expect(readWaiting(home, 42)).toBeUndefined();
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
    // A worker starts the queue's jobs.
    writeWaiting(home, job({ queue: 1 }));
    expect(issues(false)).toEqual([]);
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

it("does not keep the computer awake while a job waits", () => {
  expect(keepAwakeArgs("wait-job", 1, "darwin", {})).toBeUndefined();
  expect(keepAwakeArgs("run-issue", 1, "darwin", {})).toBeDefined();
});

describe("claimIssue", () => {
  const claim = (pid: number) => {
    mkdirSync(join(home, "state", "running"), { recursive: true });
    writeFileSync(join(home, "state", "running", "42"), String(pid));
  };

  it("gives an issue to one process", () => {
    expect(runningJob(home, 42)).toBe(false);
    expect(claimIssue(home, 42)).toBe(true);
    expect(runningJob(home, 42)).toBe(true);
    expect(claimIssue(home, 42)).toBe(false);
    expect(claimIssue(home, 43)).toBe(true);
  });

  it("gives back its own claim, not the one of a process that has the issue since", () => {
    claimIssue(home, 42);
    releaseIssue(home, 42);
    expect(runningJob(home, 42)).toBe(false);
    claimIssue(home, 42);
    claim(8);
    releaseIssue(home, 42);
    expect(runningJob(home, 42, (pid) => pid === 8)).toBe(true);
  });

  it("takes over from a process that is gone, or from before the computer started", () => {
    claim(7);
    expect(claimIssue(home, 42, () => true)).toBe(false);
    expect(claimIssue(home, 42, () => false)).toBe(true);
    claim(7);
    expect(claimIssue(home, 42, () => true, -10)).toBe(true);
    // Another start replaced the old one just now.
    claim(7);
    expect(claimIssue(home, 42, (pid) => (claim(8), pid === 8))).toBe(false);
    expect(runningJob(home, 42, (pid) => pid === 8)).toBe(true);
  });
});

describe("factory run-issue and work", () => {
  const setUp = () => {
    const dir = mkdtempSync(join(tmpdir(), "run-issue-"));
    const project = join(dir, "checkout");
    spawnSync("git", ["init", "-q", "-b", "main", project]);
    spawnSync("git", ["-C", project, "remote", "add", "origin", "https://github.com/o/r.git"]);
    const own = join(dir, "homes", "checkout");
    mkdirSync(join(own, "templates"), { recursive: true });
    for (const f of ["activation.yml", "decisions.yml", "templates/kickoff.yml"])
      writeFileSync(join(own, f), readFileSync(join("factory", f), "utf8"));
    for (const q of loadQuestions(own, resolve("factory"))) recordAnswer(own, q, "yes", "test", "2026-12-18");
    const issue = {
      number: 42,
      title: "t",
      body: "b",
      html_url: "u",
      state: "open",
      author_association: "OWNER",
      labels: [],
    };
    const answer = (over: object) => {
      writeFileSync(join(dir, "issue"), JSON.stringify({ ...issue, ...over }));
      writeFileSync(join(dir, "issues"), JSON.stringify([[{ ...issue, ...over }]]));
    };
    answer({});
    writeFileSync(
      join(dir, "gh"),
      `#!/bin/sh\ncase "$*" in *pulls*) echo '[[]]';; *issues/42*) cat "${dir}/issue";; *) cat "${dir}/issues";; esac\n`,
      { mode: 0o755 },
    );
    // The usage question says 100 %; a job itself is only noted.
    writeFileSync(
      join(dir, "claude"),
      `#!/bin/sh\ncase "$*" in *"/usage"*) sleep 1; echo '{"result":"Current session: 100% used"}';; *) echo job >> "${dir}/jobs";; esac\n`,
      { mode: 0o755 },
    );
    const env = {
      PATH: `${dir}:${process.env.PATH}`,
      HOME: dir,
      FACTORY_HOMES: join(dir, "homes"),
      FACTORY_HOME: own,
      FACTORY_DB: join(dir, "db"),
      FACTORY_WEEKLY_DIR: join(dir, "weekly"),
      FACTORY_WAITER: "1", // no waiting process beside the test
    };
    const args = (...a: string[]) => [resolve("factory/bin/factory.mjs"), "--project", project, ...a];
    const run = (over: Record<string, string>, ...a: string[]) =>
      spawnSync(process.execPath, args(...a), { encoding: "utf8", env: { ...env, ...over } });
    return { dir, own, project, answer, env, args, run };
  };
  const status = (out: string) => (JSON.parse(out) as { status: string }).status;

  it("starts a job once, also when two start at the same time", { timeout: 60_000 }, async () => {
    const { args, env, own } = setUp();
    const start = () =>
      new Promise<string>((done) => {
        const p = spawn(process.execPath, args("run-issue", "42"), { env });
        let out = "";
        p.stdout.on("data", (d: Buffer) => (out += d.toString()));
        p.on("close", () => done(status(out)));
      });
    expect((await Promise.all([start(), start()])).sort()).toEqual(["already_running", "refused_plan_usage"]);
    expect(readWaiting(own, 42)).toMatchObject({ issue: 42, started: false });
    expect(runningJob(own, 42)).toBe(false);
  });

  it(
    "leaves a waiting job alone in the session, and ends the wait of a closed issue",
    { timeout: 60_000 },
    () => {
      const { dir, own, answer, run } = setUp();
      expect(run({}, "work").stdout).toMatch(/^start +#42/);
      writeWaiting(own, job());
      expect(run({}, "work").stdout).toMatch(/^wait +#42 .*after the usage reset/);
      answer({ state: "closed" });
      expect(status(run({}, "run-issue", "42").stdout)).toBe("closed");
      expect(readWaiting(own, 42)).toBeUndefined();
      expect(existsSync(join(dir, "jobs"))).toBe(false);
    },
  );

  const queued = (dir: string) => {
    const db = openState(join(dir, "db"));
    const id = enqueue(db, { project: "checkout", repo: "o/r", issue: 42 }, now);
    const statuses = () =>
      db
        .prepare("SELECT status FROM jobs WHERE issue = 42")
        .all()
        .map((r) => r.status);
    return { id, statuses };
  };

  it(
    "waits for the queue in a worker's container, tells the owner once, and leaves the worker's claim",
    { timeout: 60_000 },
    () => {
      const { own, run } = setUp();
      const worker = { FACTORY_HEADLESS: "1", FACTORY_QUEUE_JOB: "5", FACTORY_WAITER: "" };
      expect(claimIssue(own, 42)).toBe(true);
      const first = run(worker, "run-issue", "42");
      expect(status(first.stdout)).toBe("refused_plan_usage");
      expect(first.stderr).toContain("It starts by itself after the reset");
      expect(readWaiting(own, 42)).toMatchObject({ queue: 5, started: false });
      expect(existsSync(join(own, "state", "waiting", "42.log"))).toBe(false); // no waiting process
      expect(runningJob(own, 42)).toBe(true);
      const second = run(worker, "run-issue", "42");
      expect(status(second.stdout)).toBe("refused_plan_usage");
      expect(second.stderr).not.toContain("not started");
    },
  );

  it("takes a waiting job out of the queue when it is started by hand", { timeout: 60_000 }, () => {
    const { dir, own, project, run } = setUp();
    const { id, statuses } = queued(dir);
    writeWaiting(own, job({ queue: id, root: "/work/repo", attempts: 1, spentUsd: 2 }));
    expect(status(run({}, "run-issue", "42").stdout)).toBe("refused_plan_usage");
    expect(statuses()).toEqual(["started_by_hand"]);
    const wait = readWaiting(own, 42);
    expect(wait).toMatchObject({ root: project, attempts: 1, spentUsd: 2 });
    expect(wait?.queue).toBeUndefined();
  });

  it("wait-job --stop takes it out of the queue too, but not while it runs", { timeout: 60_000 }, () => {
    const { dir, own, run } = setUp();
    const { id, statuses } = queued(dir);
    writeWaiting(own, job({ queue: id }));
    expect(status(run({}, "wait-job", "42", "--stop").stdout)).toBe("stopped");
    expect(statuses()).toEqual(["stopped"]);
    expect(readWaiting(own, 42)).toBeUndefined();
    writeWaiting(own, job({ queue: id }));
    claimIssue(own, 42);
    expect(status(run({}, "wait-job", "42", "--stop").stdout)).toBe("already_running");
    expect(readWaiting(own, 42)).toBeDefined();
  });

  it.each<Record<string, string>>([
    { CI: "true" },
    { CI: "true", FACTORY_QUEUE_JOB: "5" },
    { FACTORY_HEADLESS: "1" },
  ])("does not wait with %j", { timeout: 60_000 }, (env) => {
    const { own, run } = setUp();
    const r = run(env, "run-issue", "42");
    expect(status(r.stdout)).toBe("refused_plan_usage");
    expect(r.stderr).toContain("Start it after the reset");
    expect(readWaiting(own, 42)).toBeUndefined();
  });
});
