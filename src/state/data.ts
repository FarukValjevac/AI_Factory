// The factory's data in a git repository, so a machine that comes and goes (a cloud session) keeps it: the homes
// (settings, notes, ledger, decision log) and the project register. FACTORY_HOMES points at <data>/projects in a
// clone of a private repository; `factory data init` marks the folder, `factory data sync` commits what changed,
// takes what others pushed and pushes. A folder without the marker is never touched, so homes that happen to lie in
// some other repository (dotfiles) are safe. Hidden scenarios are not kept here: the building roles could read them.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homesBase } from "../projects/home.js";

export const DATA_MARKER = ".ai-factory-data";

/** Where the data lives, whatever the clone has checked out: a cloud session starts on no branch or on its own. */
export const DATA_BRANCH = "main";

/** Rebuilt (the database), large (raw logs of a run), or secret: never committed. */
export const DATA_IGNORE = [
  "factory.db*",
  "guards/",
  "holdout/",
  "projects/*/runs/*/",
  "projects/*/runs/*.log",
  ".env*",
  "*.pem",
  "*.key",
];

/** The folder that holds the homes and the register. */
export const dataDir = (env: NodeJS.ProcessEnv = process.env) => dirname(homesBase(env));

function git(dir: string, ...args: string[]) {
  const r = spawnSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true" },
  });
  return {
    ok: r.status === 0,
    out: (r.stdout ?? "").trim(),
    err: (r.stderr || r.error?.message || "").trim(),
  };
}

/** Is this folder the top of a git repository that `data init` marked? */
export function isDataRepo(dir: string): boolean {
  return existsSync(join(dir, DATA_MARKER)) && existsSync(join(dir, ".git"));
}

/** Marks a clone as the factory's data repository. Keeps files that are there already. */
export function initData(dir: string): string[] {
  if (!existsSync(join(dir, ".git")))
    throw new Error(
      `${dir} is not a clone of a git repository; clone your private data repository there first`,
    );
  const created: string[] = [];
  const put = (name: string, text: string) => {
    if (existsSync(join(dir, name))) return;
    writeFileSync(join(dir, name), text);
    created.push(name);
  };
  // The ignore list first: once the marker exists, a sync may commit.
  const ignore = join(dir, ".gitignore");
  const before = existsSync(ignore) ? readFileSync(ignore, "utf8") : "";
  const missing = DATA_IGNORE.filter((l) => !before.split("\n").includes(l));
  if (missing.length) {
    writeFileSync(
      ignore,
      `${before && !before.endsWith("\n") ? `${before}\n` : before}${missing.join("\n")}\n`,
    );
    created.push(".gitignore");
  }
  // Two sessions each add lines to a ledger: keep both.
  put(".gitattributes", "*.jsonl merge=union\n");
  mkdirSync(join(dir, "projects"), { recursive: true });
  put(DATA_MARKER, "The AI Factory's data. Keep this repository private.\n");
  return created;
}

export interface SyncResult {
  status: "off" | "unchanged" | "synced" | "failed";
  /** What went wrong, and what to do. The data on this machine is always kept. */
  detail?: string;
}

/**
 * Commits what changed, rebases onto what others pushed and pushes. Never loses local data: on a conflict the
 * rebase is taken back and the commit stays here. `ifChanged` skips the network when there is nothing to send.
 */
export function syncData(dir: string, o: { ifChanged?: boolean } = {}): SyncResult {
  if (!isDataRepo(dir)) return { status: "off" };
  const failed = (what: string, err: string): SyncResult => ({
    status: "failed",
    detail: `${what}: ${err.split("\n").slice(-3).join(" ")}`.slice(0, 400),
  });
  const remote = `origin/${DATA_BRANCH}`;
  const before = git(dir, "rev-parse", "--verify", "-q", "HEAD").out;

  const added = git(dir, "add", "--all");
  if (!added.ok) return failed("git add", added.err);
  if (!git(dir, "diff", "--cached", "--quiet").ok) {
    const c = git(
      dir,
      ...["-c", "user.name=ai-factory[bot]", "-c", "user.email=ai-factory@users.noreply.github.com"],
      ...["-c", "commit.gpgsign=false", "commit", "--quiet", "--no-verify", "-m", "Update factory data"],
    );
    if (!c.ok) return failed("git commit", c.err);
  }
  const known = () => git(dir, "rev-parse", "--verify", "-q", remote).ok;
  const ahead = () => !known() || git(dir, "rev-list", "--count", `${remote}..HEAD`).out !== "0";
  if (!git(dir, "rev-parse", "--verify", "-q", "HEAD").ok) return { status: "unchanged" };
  if (o.ifChanged && !ahead()) return { status: "unchanged" };

  // Another session may push between our fetch and our push: try again on its work.
  let push = { ok: false, out: "", err: "" };
  for (let attempt = 0; attempt < 3; attempt++) {
    const fetched = git(dir, "fetch", "--quiet", "origin");
    if (!fetched.ok) return failed("git fetch", fetched.err);
    if (known()) {
      const rebased = git(
        dir,
        ...["-c", "user.name=ai-factory[bot]", "-c", "user.email=ai-factory@users.noreply.github.com"],
        ...["-c", "commit.gpgsign=false", "rebase", "--quiet", remote],
      );
      if (!rebased.ok) {
        git(dir, "rebase", "--abort");
        return failed(
          `two sessions changed the same file; merge ${remote} by hand in ${dir}`,
          rebased.out || rebased.err,
        );
      }
    }
    if (!ahead()) {
      const now = git(dir, "rev-parse", "HEAD").out;
      return { status: now === before ? "unchanged" : "synced" };
    }
    push = git(dir, "push", "--quiet", "origin", `HEAD:refs/heads/${DATA_BRANCH}`);
    if (push.ok) return { status: "synced" };
  }
  return failed("git push", push.err);
}
