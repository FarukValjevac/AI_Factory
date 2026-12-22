#!/usr/bin/env node
// PreToolUse(Bash): block `git commit` and `git push` on main, pushes that target main, and force pushes.
// In headless jobs (FACTORY_HEADLESS=1) also block `gh pr merge` into the default branch: a job may merge its
// task pull requests into its own integration branch, but main is merged by the owner or operator after the job.
// Everywhere else `gh pr merge` runs only when every GitHub check of that pull request is green.
// Exit code 2 blocks the tool call and shows stderr to the agent.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const command = String(input?.tool_input?.command ?? "");
const cwd = input?.cwd || process.cwd();

const isCommit = /\bgit\s+(-C\s+\S+\s+)?commit\b/.test(command);
const isPush = /\bgit\s+(-C\s+\S+\s+)?push\b/.test(command);
const isMerge = /\bgh\s+pr\s+merge\b/.test(command);

if (isMerge && process.env.FACTORY_HEADLESS === "1") {
  const gh = (...a) => execFileSync("gh", a, { cwd, encoding: "utf8", timeout: 30_000 }).trim();
  const blockMerge = (why) => {
    process.stderr.write(
      `Blocked: ${why} A job never merges into the default branch: leave that pull request open and finish; ` +
        "the owner or operator merges it after the job. Task pull requests into the job's own branch may be merged.\n",
    );
    process.exit(2);
  };
  // The PR: first argument after `merge` that is not a flag (number, URL or branch); none = current branch's PR.
  const rest = command
    .replace(/^.*?\bgh\s+pr\s+merge\b/, "")
    .split(/[;&|]/)[0]
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const target = rest.find((a) => !a.startsWith("-"));
  let base, main;
  try {
    base = gh("pr", "view", ...(target ? [target] : []), "--json", "baseRefName", "-q", ".baseRefName");
    main = gh("repo", "view", "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name");
  } catch {
    blockMerge("could not check the pull request's base branch.");
  }
  if (!base || !main || base === main)
    blockMerge(`this pull request targets ${base || "an unknown branch"}.`);
  process.exit(0);
}
// At the start of a command, so a text that only mentions it passes.
const merge = /(?:^|[;&|(\n]|\b(?:then|do|else)\s)\s*gh\s+pr\s+merge\b([^;&|\n]*)/.exec(command);
if (merge && !/(^|\s)(--help|-h|--disable-auto)\b/.test(merge[1])) {
  const words = (merge[1].match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^["']|["']$/g, ""));
  const withValue =
    /^(-R|--repo|-t|--subject|-b|--body|-F|--body-file|-A|--author-email|--match-head-commit)$/;
  let repo, target;
  for (let i = 0; i < words.length; i++) {
    if (withValue.test(words[i])) {
      const value = words[++i];
      if (/^(-R|--repo)$/.test(words[i - 1])) repo = value;
    } else if (words[i].startsWith("--repo=")) repo = words[i].slice(7);
    else if (!words[i].startsWith("-") && !/^\d?[<>]/.test(words[i])) target ??= words[i];
  }
  const cd = /^\s*cd\s+(\S+)\s*&&/.exec(command);
  const args = ["pr", "checks", ...(target ? [target] : []), ...(repo ? ["-R", repo] : [])];
  let why;
  if ([repo, target].some((v) => v?.includes("$")))
    why = "write the pull request and repository out, without variables";
  else
    try {
      // Exit code 0: every check finished and none failed.
      execFileSync("gh", args, {
        cwd: cd ? resolve(cwd, cd[1].replace(/^["']|["']$/g, "")) : cwd,
        encoding: "utf8",
        timeout: 30_000,
        stdio: "pipe",
      });
    } catch (e) {
      why =
        e.status === 8
          ? "its checks are still running"
          : String(e.stderr || "")
              .trim()
              .split("\n")[0] || "a check failed or could not be read";
    }
  if (why) {
    process.stderr.write(
      `Blocked: no merge before every GitHub check is green (${why}). ` +
        "Wait with `gh pr checks <number> --watch`, then merge in a separate command.\n",
    );
    process.exit(2);
  }
}
if (!isCommit && !isPush) process.exit(0);

// Never rewrite published history: conflicts are resolved by merging main into the branch.
const pushArgs = command.replace(/^.*?\bpush\b/, "");
if (isPush && /(^|\s)(--force(-with-lease|-if-includes)?\b|-[a-zA-Z]*f[a-zA-Z]*\b|\+\S)/.test(pushArgs)) {
  process.stderr.write(
    "Blocked: force push. Resolve conflicts by merging main into your branch (git merge origin/main), then push normally.\n",
  );
  process.exit(2);
}

let branch = "";
try {
  // The repository the command names (`git -C <dir>` or a leading `cd <dir> &&`), else the session's directory.
  const named = /\bgit\s+-C\s+(\S+)\s+(?:commit|push)\b/.exec(command) ?? /^\s*cd\s+(\S+)\s*&&/.exec(command);
  const dir = named ? resolve(cwd, named[1].replace(/^["']|["']$/g, "")) : cwd;
  branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
} catch {
  process.exit(0); // not a git repo: nothing to protect
}

const pushesToMain = isPush && /\b(main|master)\b/.test(command.replace(/^.*\bpush\b/, ""));
if (branch === "main" || branch === "master" || pushesToMain) {
  process.stderr.write(
    `Blocked: no commits or pushes on ${branch === "main" || branch === "master" ? branch : "main"}. ` +
      "Create a branch for the issue first: git switch -c <issue>-<slug>\n",
  );
  process.exit(2);
}
process.exit(0);
