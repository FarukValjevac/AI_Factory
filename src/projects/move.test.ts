import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { movedAway, moveIn, moveOut, runningHelpers } from "./move.js";

const now = new Date("2026-12-24T14:00:00Z");
let dir: string;
let cloud: string;
let mac: string;

const put = (home: string, file: string, text: string) => {
  mkdirSync(dirname(join(home, file)), { recursive: true });
  writeFileSync(join(home, file), text);
};
const read = (home: string, file: string) => readFileSync(join(home, file), "utf8");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "move-"));
  cloud = join(dir, "cloud", "projects", "app");
  mac = join(dir, "mac", "projects", "app");
  put(cloud, "activation.yml", "jobs: {}\n");
  put(cloud, "jobs/7/plan.md", "plan");
  put(cloud, "runs/ledger.jsonl", "{}\n");
  put(cloud, "runs/7-1/attempt-1.jsonl", "raw");
  put(cloud, "runs/container-1.log", "raw");
  put(cloud, "runs/7-1/pinned-guards/hook.mjs", "copy");
  put(cloud, "runs/7-acceptance-1/final-check.log", "raw");
  put(cloud, "runs/7-1/job.json", "{}");
  put(cloud, "state/questions/1.json", "{}");
  put(cloud, "state/defaults/activation.yml", "jobs: {}\n");
  put(cloud, "jobs/state/plan.md", "a job named state");
});

describe("moving a project", () => {
  it("goes to the other place and back, and works in one of them at a time", () => {
    const old = new Date("2026-01-02T03:04:05Z");
    utimesSync(join(cloud, "jobs/7/plan.md"), old, old);
    const there = join(dir, "there.tgz");
    moveOut(cloud, "app", there, now);
    expect(movedAway(cloud)).toMatch(/app moved to another place on 2026-12-24/);
    expect(() => moveOut(cloud, "app", join(dir, "x.tgz"), now)).toThrow(/moved to another place/);

    expect(moveIn(mac, "app", there, now)).toEqual({ home: mac });
    expect(movedAway(mac)).toBeUndefined();
    expect(read(mac, "jobs/7/plan.md")).toBe("plan");
    expect(existsSync(join(mac, "runs/ledger.jsonl"))).toBe(true);
    for (const raw of [
      "runs/7-1/attempt-1.jsonl",
      "runs/7-1/job.json",
      "runs/7-1/pinned-guards",
      "runs/7-acceptance-1/final-check.log",
      "runs/container-1.log",
    ])
      expect(existsSync(join(mac, raw))).toBe(false);
    // The same file again here would make two places active.
    expect(() => moveIn(cloud, "app", there, now)).toThrow(/not newer than what is here/);
    expect(existsSync(join(mac, "state/questions"))).toBe(false);
    // The defaults the home was last given: without them, what the owner removed would come back.
    expect(existsSync(join(mac, "state/defaults/activation.yml"))).toBe(true);
    // The Coach reads the notes of the last days by their dates.
    expect(statSync(join(mac, "jobs/7/plan.md")).mtime).toEqual(new Date("2026-01-02T03:04:05Z"));
    // Only the home's own state folder stays, on every system.
    expect(read(mac, "jobs/state/plan.md")).toBe("a job named state");

    put(mac, "jobs/7/plan.md", "changed on the Mac");
    const back = join(dir, "back.tgz");
    moveOut(mac, "app", back, now);
    const { kept } = moveIn(cloud, "app", back, now);
    expect(read(cloud, "jobs/7/plan.md")).toBe("changed on the Mac");
    expect(movedAway(cloud)).toBeUndefined();
    expect(movedAway(mac)).toBeDefined();
    // What it replaced is still there, with the raw logs that never travel, and outside the homes folder.
    expect(read(kept!, "runs/7-1/attempt-1.jsonl")).toBe("raw");
    expect(dirname(kept!)).toBe(join(dir, "cloud", "replaced"));
    expect(() => moveIn(cloud, "app", there, now)).toThrow(/not newer than what is here/);
  });

  it("never replaces a home in use, or takes another project's file, by itself", () => {
    const file = join(dir, "app.tgz");
    moveOut(cloud, "app", file, now);
    expect(() => moveIn(mac, "other", file, now)).toThrow(/holds app, this project is other/);
    put(mac, "activation.yml", "mine\n");
    expect(() => moveIn(mac, "app", file, now)).toThrow(/--replace/);
    expect(read(mac, "activation.yml")).toBe("mine\n");
    const { kept } = moveIn(mac, "app", file, now, true);
    expect(read(kept!, "activation.yml")).toBe("mine\n");
    expect(read(mac, "activation.yml")).toBe("jobs: {}\n");
  });

  it("keeps the project here when packing fails, and refuses files that are not a packed home", () => {
    expect(() => moveOut(cloud, "app", join(dir, "missing", "app.tgz"), now)).toThrow(/tar failed/);
    expect(movedAway(cloud)).toBeUndefined();
    expect(existsSync(join(cloud, "move.json"))).toBe(false);

    const odd = join(dir, "odd");
    put(odd, "a", "a");
    spawnSync("tar", ["-czf", join(dir, "odd.tgz"), "-C", odd, "."]);
    expect(() => moveIn(mac, "app", join(dir, "odd.tgz"), now)).toThrow(/not made by factory move-out/);
    symlinkSync("/etc", join(cloud, "link"));
    expect(() => moveOut(cloud, "app", join(dir, "link.tgz"), now)).toThrow(/holds a link/);
    expect(movedAway(cloud)).toBeUndefined();
    spawnSync("tar", ["-czf", join(dir, "link.tgz"), "-C", cloud, "."]);
    expect(() => moveIn(mac, "app", join(dir, "link.tgz"), now)).toThrow(/holds a link/);
    expect(existsSync(mac)).toBe(false);
  });
});

/** A preview is known by its process group. */
const groupOfThisProcess = () =>
  Number(execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)], { encoding: "utf8" }));

describe("the commands", () => {
  const cli = (home: string, app: string, ...args: string[]) =>
    spawnSync(process.execPath, [resolve("factory/bin/factory.mjs"), "--project", app, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        FACTORY_HOME: home,
        FACTORY_HOMES: dirname(home),
        FACTORY_DB: join(dir, "factory.db"),
        FACTORY_REGISTER: join(dir, "projects.yml"),
        FACTORY_HEADLESS: "1",
      },
    });
  const checkout = (name: string, repo: string) => {
    const app = join(dir, name);
    spawnSync("git", ["init", "-q", app]);
    spawnSync("git", ["-C", app, "remote", "add", "origin", `https://github.com/${repo}.git`]);
    return app;
  };

  it("do nothing for a project that moved away, until it comes back", () => {
    const app = checkout("app", "me/app");
    const file = join(dir, "app.tgz");
    expect(cli(cloud, app, "move-out", file).stdout).toContain('"status":"moved_out"');
    for (const args of [
      ["work"],
      ["merge", "1"],
      ["run-issue", "1"],
      ["audit"],
      ["init"],
      ["queue", "add", "1"],
      ["decide", "card.json"],
      ["log-decision", "card.json", "{}"],
      ["kickoff-answer", "stack", "x"],
      ["audit-pick", "1"],
      ["gate", "1", "1"],
      ["coach", "--dry-run"],
      ["garden", "--dry-run"],
    ]) {
      const r = cli(cloud, app, ...args);
      expect([args[0], r.status]).toEqual([args[0], 6]);
      expect(r.stderr).toMatch(/moved to another place/);
    }
    expect(cli(cloud, app, "lead-prompt").stdout).toMatch(/^STOP: me\/app moved to another place/);
    expect(cli(cloud, app, "session-listen")).toMatchObject({ status: 0, stdout: "", stderr: "" });
    const hook = spawnSync(process.execPath, [resolve(".claude/hooks/guard-implementers.mjs")], {
      encoding: "utf8",
      env: { ...process.env, FACTORY_HOME: cloud, CLAUDE_PROJECT_DIR: app },
      input: JSON.stringify({
        hook_event_name: "PreToolUse",
        tool_name: "Agent",
        tool_use_id: "t",
        tool_input: { subagent_type: "factory:implementer" },
      }),
    });
    expect(hook.status).toBe(2);
    expect(cli(cloud, app, "move-in", file).stderr).toMatch(/--replace takes this file back/);
    expect(cli(cloud, app, "move-in", file, "--replace").stdout).toContain('"status":"moved_in"');
    expect(cli(cloud, app, "lead-prompt").stdout).not.toMatch(/^STOP/);
  }, 30_000); // starts the command many times

  it("know a project by its repository, not its local name", () => {
    const file = join(dir, "app.tgz");
    cli(cloud, checkout("app", "me/app"), "move-out", file);
    const other = cli(mac, checkout("other/app", "you/app"), "move-in", file);
    expect(other.stderr).toMatch(/holds me\/app, this project is you\/app/);
    expect(cli(mac, checkout("my-app", "Me/App"), "move-in", file).stdout).toContain("moved_in");
  });

  it.each([
    [
      "runs/7-1/job.json",
      () => JSON.stringify({ issue: 7, attempt: 1, pid: process.pid }),
      /the job for #7 runs/,
    ],
    ["state/implementers/a1", () => "1", /1 implementer\(s\) run in a session/],
    ["runs/preview.json", () => JSON.stringify({ pid: groupOfThisProcess() }), /a preview runs/],
  ])("refuse to move while work goes on: %s", (file, text, why) => {
    put(cloud, file, text());
    const r = cli(cloud, checkout("app", "me/app"), "move-out", join(dir, "app.tgz"));
    expect(r.stderr).toMatch(why);
    expect(existsSync(join(dir, "app.tgz"))).toBe(false);
  });
});

describe("runningHelpers", () => {
  it("does not count a reserved place that nobody took after 5 minutes", () => {
    const h = mkdtempSync(join(tmpdir(), "helpers-"));
    mkdirSync(join(h, "state", "implementers"), { recursive: true });
    for (const f of ["pending-t1", "a1"]) writeFileSync(join(h, "state", "implementers", f), "");
    const after = (minutes: number) => runningHelpers(h, new Date(Date.now() + minutes * 60_000));
    expect([after(1), after(6), after(200)]).toEqual([2, 1, 0]);
  });
});
