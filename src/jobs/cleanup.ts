// What helpers of an interactive job (/factory:start) leave in the project: Claude Code gives each isolated helper a
// worktree `.claude/worktrees/agent-<id>` on a branch `worktree-agent-<id>`. `factory cleanup` removes those, with
// their containers, when nothing in them would be lost, and names the rest. Other worktrees and branches stay.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { DockerDeps } from "./hygiene.js";

export interface CleanupReport {
  removed: string[];
  /** What stays, with the reason. */
  kept: { name: string; why: string }[];
}

const HELPER = /^agent-[\w-]+$/;

export function cleanupHelpers(root: string, docker: DockerDeps): CleanupReport {
  const report: CleanupReport = { removed: [], kept: [] };
  const git = (dir: string, ...args: string[]) => {
    const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
    return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  const base = join(realpathSync(root), ".claude", "worktrees");
  for (const name of existsSync(base) ? readdirSync(base).filter((d) => HELPER.test(d)) : []) {
    const dir = join(base, name);
    // Commits only this worktree knows (a detached HEAD) would be lost with it.
    const only = git(dir, "rev-list", "--count", "HEAD", "--not", "--branches", "--remotes");
    // Without --force, git refuses a worktree with changes or untracked files, and a locked one.
    const gone = only.out === "0" ? git(root, "worktree", "remove", dir) : undefined;
    if (gone?.ok) report.removed.push(`worktree ${name}`);
    else
      report.kept.push({ name: `worktree ${name}`, why: gone?.err ?? "has commits that are on no branch" });
  }
  const branches = git(root, "for-each-ref", "--format=%(refname:short)", "refs/heads/worktree-agent-*");
  for (const branch of branches.out.split("\n").filter(Boolean)) {
    if (git(root, "rev-list", "--count", branch, "--not", "--remotes").out !== "0") {
      report.kept.push({ name: `branch ${branch}`, why: "has commits that are not pushed" });
      continue;
    }
    const gone = git(root, "branch", "-D", branch); // refused while a kept worktree has it checked out
    if (gone.ok) report.removed.push(`branch ${branch}`);
    else report.kept.push({ name: `branch ${branch}`, why: gone.err });
  }
  for (const p of docker.list() ?? []) {
    const files = (p.ConfigFiles ?? "").split(",").filter(Boolean);
    const helper = files.map((f) =>
      f.startsWith(`${base}/`) ? f.slice(base.length + 1).split("/")[0]! : "",
    );
    // Only a helper's own stack, and only once its worktree is gone.
    if (!files.length || !helper.every((h) => HELPER.test(h) && !existsSync(join(base, h)))) continue;
    docker.down(p.Name);
    report.removed.push(`containers ${p.Name}`);
  }
  return report;
}
