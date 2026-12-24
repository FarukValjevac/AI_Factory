#!/usr/bin/env node
// PreToolUse(Bash): block `git commit` and `git push` on main, pushes that target main, and force pushes.
// In headless jobs (FACTORY_HEADLESS=1) also block `gh pr merge` into the default branch: a job may merge its
// task pull requests into its own integration branch, but main is merged by the owner or operator after the job.
// Everywhere else `gh pr merge` runs only when every GitHub check of that pull request is green. The same goes for a
// merge (or an auto-merge) with `gh api -X PUT`, the direct way in a cloud session.
// Exit code 2 blocks the tool call and shows stderr to the agent.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expandVariables, readCommand } from "./lib/command.mjs";
import { guardsApply } from "./lib/home.mjs";
import { noteTrouble } from "./lib/note.mjs";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
if (!guardsApply(input)) process.exit(0); // a project that does not use the factory
noteTrouble("guard-main", input);
const typed = String(input?.tool_input?.command ?? "");
const shell = /\b(?:(?:ba|z|da)?sh|eval)\b/.test(typed);
const withoutHeredocs = typed.replace(/<<-?\s*(["']?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, "$3");
const dropText = (q) => (/\s/.test(q) && !/\$\(|`/.test(q) ? '"text"' : q);
// Texts are no commands: drop here-documents and quoted text with spaces (messages, pull request bodies), unless a
// shell gets them to run.
const plain = shell ? typed : withoutHeredocs.replace(/'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g, dropText);
const cwd = input?.cwd || process.cwd();

// `git` with its own options (`git -C dir`, `git -c a=b`, `git --no-pager`) and `gh pr` with a repository before `merge`.
// A word: quoted parts match in one way only, or the time would double with every option.
const WORD = String.raw`(?:"[^"]*"|'[^']*'|[^\s;&|"'])+(?=\s)`;
const GIT = String.raw`\bgit\s+(?:(?:-[cC]|--(?:git-dir|work-tree|namespace))\s+${WORD}\s+|(?!(?:-[cC]|--(?:git-dir|work-tree|namespace))\s)-${WORD}\s+)*`;
const GH_MERGE = String.raw`\bgh\s+pr\s+((?:-R\s*|--repo[\s=]+)${WORD}\s+)?merge\b`;
// The arguments of a command up to its end; the \`&\` of a redirection (\`2>&1\`) does not end it.
const ARGS = String.raw`(?=((?:[<>]&|&>|[^;&|\n])*))`; // only looked at: `$(…)` in them may hold the next one
// Where a command can start: after what ends the one before, then words that only introduce one and variables set for it.
const START = String.raw`(?:^|[;&|()\n]|\b(?:then|do|else)\s)\s*(?:(?:[{!]|time|command|exec|env|nohup|sudo|timeout\s+\S+|then|do|else|elif|if|while|until|\w+=(?:"[^"]*"|'[^']*'|[^\s"'])*(?=\s))\s+)*`;
const withoutRedirections = (args) =>
  args.replace(/(?:(?<=^|\s)\d+)?(?:&>{1,2}|[<>]{1,3}&?)\s*[^\s;&|]+/g, " ");

const answers = new Map();
/** Runs `gh` once per question, also when both readings ask it. */
function askGh(args, options) {
  const key = JSON.stringify([args, options.cwd]);
  if (!answers.has(key))
    try {
      answers.set(key, { out: execFileSync("gh", args, { encoding: "utf8", timeout: 30_000, ...options }) });
    } catch (error) {
      answers.set(key, { error });
    }
  const { out, error } = answers.get(key);
  if (error) throw error;
  return out;
}

const branches = new Map();
/** The branch checked out in `dir`; undefined when that is no git repository. */
function branchOf(dir) {
  if (!branches.has(dir)) {
    const r = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: dir, encoding: "utf8" });
    branches.set(dir, r.status === 0 ? r.stdout.trim() : undefined);
  }
  return branches.get(dir);
}

/** Why the pull request at this REST path (repos/<owner>/<repo>/pulls/<n>) may not be merged; undefined when it may. */
function apiMergeBlocked(path, startDir) {
  const repo = path.split("/pulls/")[0];
  const lines = (api, q) =>
    askGh(["api", api, "-q", q], { cwd: startDir, stdio: "pipe" }).split("\n").filter(Boolean);
  try {
    const [sha, state] = lines(path, ".head.sha, .mergeable_state");
    // The REST merge does not stop for branch protection by itself (protectionBlocker in src/github/rest.ts).
    if (/^(blocked|behind)$/.test(state)) return `GitHub reports the pull request as ${state}`;
    // The rule of newestRuns in src/github/rest.ts: only a later result of the same check in the same pull request
    // workflow replaces one, never a skipped check. In doubt both count.
    const workflows = new Map(
      lines(
        `${repo}/actions/runs?head_sha=${sha}&per_page=100`,
        '.workflow_runs[] | "\\(.check_suite_id) \\(.workflow_id)/\\(.event)/\\(.head_branch)"',
      ).map((l) => l.split(" ")),
    );
    const [total, ...runs] = lines(
      `${repo}/commits/${sha}/check-runs?per_page=100`,
      '.total_count, (.check_runs[] | "\\(.id) \\(.check_suite.id) \\(if .status == "completed" then .conclusion else "pending" end) \\(.name)")',
    );
    if (Number(total) !== runs.length) return "not every check could be read";
    const results = runs.map((run) => {
      const [, id, suite, result, name] = /^(\d+) (\S+) (\S+) (.*)$/.exec(run);
      const workflow = workflows.get(suite);
      const check = workflow && /^\d+\/pull_request/.test(workflow) ? `${workflow} ${name}` : undefined;
      return { id: Number(id), suite, result, check };
    });
    const replaced = (old) =>
      old.check &&
      results.some(
        (r) => r.check === old.check && r.id > old.id && r.suite !== old.suite && r.result !== "skipped",
      );
    const statuses = lines(`${repo}/commits/${sha}/status?per_page=100`, ".statuses[].state");
    const counted = [...results.filter((r) => !replaced(r)).map((r) => r.result), ...statuses];
    if (counted.some((r) => !/^(success|neutral|skipped|pending)$/.test(r))) return "a check failed";
    if (counted.includes("pending")) return "its checks are still running";
    return counted.includes("success") ? undefined : "no check has passed on its last commit";
  } catch (e) {
    return (
      String(e.stderr || "")
        .trim()
        .split("\n")[0] || "its checks could not be read"
    );
  }
}
/** One reading of the command: where it starts and what it holds. */
function read(command) {
  /** The folder a leading `cd <dir>` moves to (after plain assignments); without `&&` a failed cd stays here. */
  const cd =
    /^\s*(?:\w+=[^\s;&]*(?:\s*(?:;|&&)\s*|\s+))*cd\s+("[^"]*"|'[^']*'|[^\s;&|]+)[ \t]*(&&|;|\n)/.exec(
      command,
    );
  const cdDir = cd ? resolve(cwd, cd[1].replace(/^["']|["']$/g, "")) : cwd;
  const startDir = cd?.[2] === "&&" || existsSync(cdDir) ? cdDir : cwd;

  return {
    command,
    startDir,
    isCommit: new RegExp(`${GIT}commit\\b`).test(command),
    isPush: new RegExp(`${GIT}push\\b`).test(command),
  };
}

/** The repository and the pull request that the words around `merge` name. */
function mergeWords(args) {
  const words = (withoutRedirections(args).match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) =>
    w.replace(/^["']|["']$/g, ""),
  );
  const withValue =
    /^(-R|--repo|-t|--subject|-b|--body|-F|--body-file|-A|--author-email|--match-head-commit)$/;
  let repo, target;
  for (let i = 0; i < words.length; i++) {
    if (withValue.test(words[i])) {
      const value = words[++i];
      if (/^(-R|--repo)$/.test(words[i - 1])) repo = value;
    } else if (/^(--repo=|-R)/.test(words[i])) repo = words[i].replace(/^(--repo=|-R)/, "");
    else if (!words[i].startsWith("-")) target ??= words[i];
  }
  return { repo, target };
}

/** Headless jobs: no `gh pr merge` into the default branch. */
function checkHeadlessMerge({ command }) {
  if (process.env.FACTORY_HEADLESS !== "1") return;
  const askOr = (...a) => {
    try {
      return askGh(a, { cwd }).trim();
    } catch {
      return blockMerge("could not check the pull request's base branch.");
    }
  };
  const blockMerge = (why) => {
    process.stderr.write(
      `Blocked: ${why} A job never merges into the default branch: leave that pull request open and finish; ` +
        "the owner or operator merges it after the job. Task pull requests into the job's own branch may be merged.\n",
    );
    process.exit(2);
  };
  for (const [, before = "", args] of command.matchAll(new RegExp(GH_MERGE + ARGS, "g"))) {
    // The PR: first argument after `merge` that is not a flag (number, URL or branch); none = current branch's PR.
    const { repo, target } = mergeWords(before + args);
    const base = askOr(
      "pr",
      "view",
      ...(target ? [target] : []),
      ...(repo ? ["-R", repo] : []),
      "--json",
      "baseRefName",
      "-q",
      ".baseRefName",
    );
    const main = askOr(
      "repo",
      "view",
      ...(repo ? [repo] : []),
      "--json",
      "defaultBranchRef",
      "-q",
      ".defaultBranchRef.name",
    );
    if (!base || !main || base === main)
      blockMerge(`this pull request targets ${base || "an unknown branch"}.`);
  }
}

/** Interactive sessions: `gh pr merge` only with green checks. */
function checkMerge({ command, startDir }) {
  if (process.env.FACTORY_HEADLESS === "1") return;
  // At the start of a command, so a text that only mentions it passes.
  for (const [, before = "", given] of command.matchAll(new RegExp(START + GH_MERGE + ARGS, "g"))) {
    if (/(^|\s)(--help|-h|--disable-auto)\b/.test(given)) continue;
    const { repo, target } = mergeWords(before + given);
    const args = ["pr", "checks", ...(target ? [target] : []), ...(repo ? ["-R", repo] : [])];
    let why;
    if ([repo, target].some((v) => v?.includes("$")))
      why = "write the pull request and repository out, without variables";
    else {
      const gh = (...a) => askGh(a, { cwd: startDir, stdio: "pipe" }).trim();
      try {
        gh(...args); // exit code 0: every check finished and none failed
      } catch (e) {
        why =
          e.status === 8
            ? "its checks are still running"
            : String(e.stderr || "")
                .trim()
                .split("\n")[0] || "a check failed or could not be read";
        // A run started by hand (release pull requests) is not listed there, only on the commit.
        if (/^no checks reported/.test(why))
          try {
            const view = gh(
              "pr",
              "view",
              ...args.slice(2),
              "--json",
              "headRefOid,url",
              "-q",
              '.url + " " + .headRefOid',
            );
            const [, name, sha] = /github\.com\/([^/]+\/[^/]+)\/pull\/\d+ (\w+)$/.exec(view) ?? [];
            const runs = gh(
              "api",
              `repos/${name}/commits/${sha}/check-runs`,
              "-q",
              ".check_runs[].conclusion",
            );
            const results = runs.split("\n");
            if (results.includes("success") && results.every((r) => /^(success|neutral|skipped)$/.test(r)))
              why = undefined;
          } catch {
            // Unknown stays blocked.
          }
      }
    }
    if (why) {
      process.stderr.write(
        `Blocked: no merge before every GitHub check is green (${why}). ` +
          "Wait with `gh pr checks <number> --watch`, then merge in a separate command.\n",
      );
      process.exit(2);
    }
  }
}

/**
 * A merge with `gh api`, anywhere in the command and behind any prefix. One whose pull request is not written out is
 * blocked, not skipped.
 */
function checkApiMerge({ command, startDir, isPush }) {
  const api = command.replace(/\\\n/g, " ");
  if (!/\bgh\s+api\b/.test(api) || !/\s(?:-X|--method)[\s=]*["']?PUT\b/i.test(api)) return;
  const merges = api.match(/\/(?:auto_)?merge(?![\w/.-])/g) ?? [];
  if (!merges.length) return;
  const paths = [
    ...api.matchAll(/(repos\/[^\s"'/$`{]+\/[^\s"'/$`{]+\/pulls\/\d+)\/(?:ccr\/auto_)?merge(?![\w/.-])/g),
  ].map((m) => m[1]);
  let why;
  if (process.env.FACTORY_HEADLESS === "1") why = "a job merges only with the factory's merge command";
  else if (isPush) why = "the push starts new checks: merge in a later command";
  else if (paths.length < merges.length)
    why = "write it out as repos/<owner>/<repo>/pulls/<number>/merge, without variables, {owner} or $(...)";
  else for (const path of new Set(paths)) why ??= apiMergeBlocked(path, startDir);
  if (why) {
    process.stderr.write(
      `Blocked: no merge before every GitHub check is green (${why}). Merge in a separate command once they are.\n`,
    );
    process.exit(2);
  }
}

/** No commits or pushes on main, no pushes to main, no force pushes. */
function checkPush({ command, startDir, isCommit, isPush }) {
  if (!isCommit && !isPush) return;

  // Never rewrite published history: conflicts are resolved by merging main into the branch.
  // The arguments of every push in the command, each up to its end.
  const pushes = [...command.matchAll(new RegExp(`${GIT}push\\b${ARGS}`, "g"))].map((m) => m[1]);
  const pushArgs = pushes.join("\n");
  if (isPush && /(^|\s)(--force(-with-lease|-if-includes)?\b|-[a-zA-Z]*f[a-zA-Z]*\b|\+\S)/.test(pushArgs)) {
    process.stderr.write(
      "Blocked: force push. Resolve conflicts by merging main into your branch (git merge origin/main), then push normally.\n",
    );
    process.exit(2);
  }

  const pushesToMain = /(^|[\s:/"'+])(main|master)(?=["'\s:)<>]|$)/m.test(pushArgs);
  // Each commit and push in the repository it names (`git -C <dir>` or a leading `cd <dir>`), else the session's.
  for (const [call, verb, args] of command.matchAll(new RegExp(`${GIT}(commit|push)\\b${ARGS}`, "g"))) {
    const dir = [...call.matchAll(new RegExp(`\\s-C\\s+(${WORD})`, "g"))].reduce(
      (d, m) => resolve(d, m[1].replace(/^["']|["']$/g, "")),
      startDir,
    );
    const branch = branchOf(dir);
    // Not a git repository: nothing to protect. A folder that cannot be read (`-C $DIR`) may be one.
    if (branch === undefined && existsSync(dir)) continue;
    const onMain = branch === "main" || branch === "master";
    // On main, a push that names other branches (deleting a merged one) does not touch main.
    const refs = withoutRedirections(args)
      .split(/\s+/)
      .filter((w) => w && !w.startsWith("-"));
    const namesOthers =
      verb === "push" &&
      refs.length > 1 &&
      !/--(all|mirror)\b/.test(args) &&
      !refs.some((r) => /^["']?(HEAD|@)["']?$|\$/.test(r));
    if (pushesToMain || (onMain && !namesOthers)) {
      process.stderr.write(
        `Blocked: no commits or pushes on ${onMain ? branch : "main"}. ` +
          "Create a branch for the issue first: git switch -c <issue>-<slug>\n",
      );
      process.exit(2);
    }
  }
}

/** Blocks (exit 2) when this reading of the command holds something forbidden. */
function check(reading) {
  checkHeadlessMerge(reading);
  checkMerge(reading);
  checkApiMerge(reading);
  checkPush(reading);
}

// No single reading gets every quote right, so there are several and each can block. The first one takes quotes one
// after the other: an apostrophe in a comment or a quote inside `"$(…)"` can hide a command from it.
const simple = read(expandVariables(plain));
check(simple);
if (!shell) {
  // Knows comments and escapes, but no nesting.
  const escapes = withoutHeredocs.replace(
    /\\[\s\S]|\$'(?:\\[\s\S]|[^'\\])*'|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|(?<=^|[\s;&|(])#[^\n]*/g,
    (q) => (q[0] === "#" ? q.replace(/["'`]/g, "") : q[0] === "\\" ? q : dropText(q)),
  );
  checkApiMerge({ ...simple, command: expandVariables(escapes) });
  // Reads quotes, comments, here-documents and nesting as a shell does.
  for (const source of new Set([withoutHeredocs, typed])) check(read(expandVariables(readCommand(source))));
}
