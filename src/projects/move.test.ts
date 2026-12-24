import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { movedAway, moveIn, moveOut } from "./move.js";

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
  put(cloud, "state/questions/1.json", "{}");
});

describe("moving a project", () => {
  it("goes to the other place and back, and works in one of them at a time", () => {
    const there = join(dir, "there.tgz");
    moveOut(cloud, "app", there, now);
    expect(movedAway(cloud)).toMatch(/app moved to another place on 2026-12-24/);
    expect(() => moveOut(cloud, "app", join(dir, "x.tgz"), now)).toThrow(/moved to another place/);

    expect(moveIn(mac, "app", there, now)).toEqual({ home: mac });
    expect(movedAway(mac)).toBeUndefined();
    expect(read(mac, "jobs/7/plan.md")).toBe("plan");
    expect(existsSync(join(mac, "runs/ledger.jsonl"))).toBe(true);
    expect(existsSync(join(mac, "runs/7-1/attempt-1.jsonl"))).toBe(false);
    expect(existsSync(join(mac, "state"))).toBe(false);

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
    expect(() => moveIn(cloud, "app", there, now, true)).toThrow(/older than what is here/);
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

it("the commands start nothing for a project that moved away", () => {
  const app = join(dir, "app");
  mkdirSync(app);
  spawnSync("git", ["init", "-q", app]);
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, [resolve("factory/bin/factory.mjs"), "--project", app, ...args], {
      encoding: "utf8",
      env: { ...process.env, FACTORY_HOME: cloud, FACTORY_HOMES: dirname(cloud), FACTORY_HEADLESS: "1" },
    });
  const file = join(dir, "app.tgz");
  expect(cli("move-out", file).stdout).toContain('"status":"moved_out"');
  for (const command of [["work"], ["merge", "1"], ["run-issue", "1"], ["audit"], ["init"]]) {
    const r = cli(...command);
    expect([command[0], r.status]).toEqual([command[0], 6]);
    expect(r.stderr).toMatch(/moved to another place/);
  }
  // The session's Claude reads this output instead of its instructions.
  expect(cli("lead-prompt").stdout).toMatch(/^STOP: app moved to another place/);
  expect(cli("move-in", file).stdout).toContain('"status":"moved_in"');
  expect(cli("lead-prompt").stdout).not.toMatch(/^STOP/);
});
