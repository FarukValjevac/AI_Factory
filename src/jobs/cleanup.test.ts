import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cleanupHelpers } from "./cleanup.js";

const git = (dir: string, ...args: string[]) => {
  const id = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
  const r = spawnSync("git", ["-C", dir, ...id, ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
};

/** A project with a remote. */
function project() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "cleanup-")));
  const root = join(dir, "app");
  spawnSync("git", ["init", "-q", "--bare", join(dir, "remote.git")]);
  spawnSync("git", ["init", "-q", "-b", "trunk", root]);
  git(root, "commit", "-q", "--allow-empty", "-m", "start");
  git(root, "remote", "add", "origin", join(dir, "remote.git"));
  git(root, "push", "-q", "origin", "trunk");
  const helper = (name: string) => {
    const wt = join(root, ".claude", "worktrees", name);
    git(root, "worktree", "add", "-q", "-b", `worktree-${name}`, wt);
    return wt;
  };
  return { root, helper };
}

describe("cleanupHelpers", () => {
  it("removes finished helpers with their branch and containers, and nothing else", () => {
    const { root, helper } = project();
    const done = helper("agent-1");
    const own = helper("my-feature");
    const down: string[] = [];
    const r = cleanupHelpers(root, {
      list: () => [
        { Name: "agent-1", ConfigFiles: join(done, "compose.yaml") },
        { Name: "app", ConfigFiles: join(root, "compose.yaml") },
        { Name: "mine", ConfigFiles: join(own, "compose.yaml") },
        { Name: "other", ConfigFiles: "/elsewhere/.claude/worktrees/agent-1/compose.yaml" },
        { Name: "unknown" },
      ],
      down: (n) => down.push(n),
    });
    expect(r).toEqual({
      removed: ["worktree agent-1", "branch worktree-agent-1", "containers agent-1"],
      kept: [],
    });
    expect(down).toEqual(["agent-1"]);
    expect(git(root, "branch", "--format=%(refname:short)").split("\n")).toEqual([
      "trunk",
      "worktree-my-feature",
    ]);
  });

  it("keeps whatever would be lost, with its containers, and says why", () => {
    const { root, helper } = project();
    const dirty = helper("agent-dirty");
    writeFileSync(join(dirty, "new.txt"), "x");
    git(helper("agent-ahead"), "commit", "-q", "--allow-empty", "-m", "work");
    const detached = helper("agent-detached");
    git(detached, "checkout", "-q", "--detach");
    git(detached, "commit", "-q", "--allow-empty", "-m", "loose");
    const down: string[] = [];
    const r = cleanupHelpers(root, {
      list: () => [{ Name: "agent-dirty", ConfigFiles: join(dirty, "compose.yaml") }],
      down: (n) => down.push(n),
    });
    expect(down).toEqual([]);
    expect(r.removed).toEqual(["worktree agent-ahead", "branch worktree-agent-detached"]);
    expect(r.kept.map((k) => k.name)).toEqual([
      "worktree agent-detached",
      "worktree agent-dirty",
      "branch worktree-agent-ahead",
      "branch worktree-agent-dirty",
    ]);
  });
});
