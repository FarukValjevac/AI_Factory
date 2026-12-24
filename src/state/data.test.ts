import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DATA_MARKER, dataDir, initData, syncData } from "./data.js";

const git = (dir: string, ...a: string[]) =>
  execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: "pipe" }).trim();

/** A bare remote and `n` clones of it, the first one marked and synced. */
function setup(n = 2) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "data-")));
  const remote = join(base, "remote.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  const clones: string[] = [];
  for (let i = 0; i < n; i++) {
    const dir = join(base, `c${i}`);
    execFileSync("git", ["clone", "-q", remote, dir], { stdio: "pipe" });
    if (i === 0) {
      git(dir, "checkout", "-q", "-B", "main");
      initData(dir);
      expect(syncData(dir)).toEqual({ status: "synced" });
    }
    clones.push(dir);
  }
  return { remote, clones };
}

function put(dir: string, file: string, text: string) {
  const f = join(dir, file);
  mkdirSync(join(f, ".."), { recursive: true });
  writeFileSync(f, text);
}

describe("factory data repository", () => {
  it("is the folder that holds the homes and the register", () => {
    expect(dataDir({ FACTORY_HOMES: "/d/projects" })).toBe("/d");
  });

  it("never touches a repository without the marker", () => {
    const { clones } = setup(1);
    const dir = clones[0]!;
    git(dir, "rm", "-q", DATA_MARKER);
    put(dir, "projects/app/kickoff.md", "x");
    expect(syncData(dir)).toEqual({ status: "off" });
    expect(git(dir, "status", "--porcelain")).toContain("projects/");
  });

  it("refuses to mark a folder that is not a clone", () => {
    expect(() => initData(mkdtempSync(join(tmpdir(), "plain-")))).toThrow(/not a clone/);
  });

  it("brings one machine's notes to the next, without raw logs, the database, scenarios or secrets", () => {
    const { clones } = setup();
    const [a, b] = clones as [string, string];
    put(a, "projects.yml", "projects: []\n");
    put(a, "projects/app/jobs/7/plan.md", "plan");
    put(a, "projects/app/runs/ledger.jsonl", "{}\n");
    const kept = [
      "factory.db",
      "projects/app/runs/7-1/attempt-1.jsonl",
      "holdout/app/s.yml",
      "projects/app/.env",
    ];
    for (const f of kept) put(a, f, "private");
    expect(syncData(a, { ifChanged: true })).toEqual({ status: "synced" });
    expect(syncData(a, { ifChanged: true })).toEqual({ status: "unchanged" });

    expect(syncData(b)).toEqual({ status: "synced" });
    expect(readFileSync(join(b, "projects/app/jobs/7/plan.md"), "utf8")).toBe("plan");
    expect(existsSync(join(b, "projects.yml"))).toBe(true);
    for (const f of kept) expect(existsSync(join(b, f))).toBe(false);
  });

  it("saves to main from a clone that is on no branch, as cloud sessions start", () => {
    const { clones, remote } = setup();
    const [a, b] = clones as [string, string];
    syncData(b);
    git(b, "checkout", "-q", "--detach", "origin/main");
    put(a, "projects/app/kickoff.md", "a");
    put(b, "projects/web/kickoff.md", "b");
    expect(syncData(a).status).toBe("synced");
    expect(syncData(b, { ifChanged: true })).toEqual({ status: "synced" });
    expect(git(remote, "ls-tree", "-r", "--name-only", "main")).toMatch(/app\/kickoff.md\n.*web\/kickoff.md/);
  });

  it("keeps the ledger lines of two sessions that worked at the same time", () => {
    const { clones } = setup();
    const [a, b] = clones as [string, string];
    const ledger = "projects/app/runs/ledger.jsonl";
    put(a, ledger, '{"n":0}\n');
    syncData(a);
    syncData(b);
    put(a, ledger, '{"n":0}\n{"n":1}\n');
    put(b, ledger, '{"n":0}\n{"n":2}\n');
    expect(syncData(a).status).toBe("synced");
    expect(syncData(b).status).toBe("synced");
    expect(readFileSync(join(b, ledger), "utf8").trim().split("\n").sort()).toEqual([
      '{"n":0}',
      '{"n":1}',
      '{"n":2}',
    ]);
  });

  it("keeps this machine's version and says so when both changed the same settings", () => {
    const { clones } = setup();
    const [a, b] = clones as [string, string];
    put(a, "projects/app/activation.yml", "cap: 1\n");
    put(b, "projects/app/activation.yml", "cap: 2\n");
    expect(syncData(a).status).toBe("synced");
    const r = syncData(b);
    expect(r.status).toBe("failed");
    expect(r.detail).toMatch(/same file/);
    expect(readFileSync(join(b, "projects/app/activation.yml"), "utf8")).toBe("cap: 2\n");
    expect(existsSync(join(b, ".git", "rebase-merge"))).toBe(false);
  });

  it("the hook pushes after a turn, and reports a failure without blocking", () => {
    const { clones, remote } = setup(1);
    const dir = clones[0]!;
    const hook = (event: string) =>
      spawnSync(process.execPath, [resolve(".claude/hooks/sync-data.mjs")], {
        encoding: "utf8",
        input: JSON.stringify({ hook_event_name: event }),
        env: { ...process.env, FACTORY_HOMES: join(dir, "projects"), FACTORY_HEADLESS: "" },
      });
    put(dir, "projects/app/kickoff.md", "answers");
    expect(hook("Stop")).toMatchObject({ status: 0, stdout: "" });
    expect(git(remote, "show", "main:projects/app/kickoff.md")).toBe("answers");

    git(dir, "remote", "set-url", "origin", join(dir, "gone.git"));
    put(dir, "projects/app/kickoff.md", "more");
    const r = hook("Stop");
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).systemMessage).toMatch(/not saved to GitHub/);
  });
});
