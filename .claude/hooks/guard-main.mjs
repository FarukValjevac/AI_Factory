#!/usr/bin/env node
// PreToolUse(Bash): block `git commit` and `git push` on main, pushes that target main, and force pushes.
// In headless jobs (FACTORY_HEADLESS=1) also block `gh pr merge` into the default branch: a job may merge its
// task pull requests into its own integration branch, but main is merged by the owner or operator after the job.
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
