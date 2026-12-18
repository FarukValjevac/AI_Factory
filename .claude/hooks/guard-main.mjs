#!/usr/bin/env node
// PreToolUse(Bash): block `git commit` and `git push` on main, pushes that target main, and force pushes.
// Exit code 2 blocks the tool call and shows stderr to the agent.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const command = String(input?.tool_input?.command ?? "");
const cwd = input?.cwd || process.cwd();

const isCommit = /\bgit\s+(-C\s+\S+\s+)?commit\b/.test(command);
const isPush = /\bgit\s+(-C\s+\S+\s+)?push\b/.test(command);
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
  branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd, encoding: "utf8" }).trim();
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
