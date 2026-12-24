// What credits Claude in a git or gh command: lines and links in the texts it publishes, and `claude/…` branches it
// creates or pushes. For owners who switched attribution off (FACTORY_ATTRIBUTION=off).
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { expandVariables, readCommand } from "./command.mjs";
import { COMMAND, messageFiles, readMessageFile, unreadable, writesApi } from "./message.mjs";

/** A text that only talks about Claude or Claude Code matches none of these. In a JSON file line ends are `\n`. */
const CREDITS = [
  /co-authored-by:[^\n\\<"']{0,200}\bclaude\b/i,
  /\bnoreply@anthropic\.com\b/i,
  /\buser\.name=["']?claude\b/i,
  /\bclaude-session:/i,
  /\bclaude-projects-attribution\b/i,
  /🤖 *generated\b/i,
  /(?<![a-z])generated (?:with|by) \[claude\b[^\]\n]*\]\(/i,
  /(?:^|["'=]|\\n)[ _*>-]{0,9}generated (?:with|by) claude(?: code)?[ _*.]{0,9}(?:\(?https?:[^\s"'\\)]{1,200}\)?[ _*.]{0,9})?(?=$|["']|\\n)/im,
  /(?<![a-z])requested by[^\n]{0,120}\[project thread\]/i,
  /\bclaude\.ai\/(?:code\/)?(?:sessions?|project|chat|share)[/_]/i,
];

const GIT_TEXTS = new Set(["commit", "tag", "merge", "notes", "commit-tree"]);
const GH_TEXTS =
  /^(?:pr (?:create|edit|comment|review|merge|close|reopen)|issue (?:create|edit|comment|close|reopen)|release (?:create|edit)|repo (?:create|edit))$/;
const HEREDOC = /<<-?[ \t]*(["']?)\\?(\w+)\1([^\n]*)\n([\s\S]*?)\n[ \t]*\2(?=[\s)]|$)/g;
/** Words before the command itself: `then git …`, `env A=b git …`. */
const BEFORE = /^(?:then|do|else|elif|if|while|until|time|command|exec|env|nohup|sudo|!|\{|\w+=.*)$/;
/** Options of git itself that take the next word. */
const WITH_VALUE = /^(?:-[cC]|--(?:git-dir|work-tree|namespace))$/;
const isClaude = (branch) => branch?.startsWith("claude/");
const branchName = (ref) => ref.replace(/^refs\/heads\//, "");

/** The words of one simple command, as `{ program, verb, args, dir }`; git's own options are taken off. */
function parse(command) {
  const words = command
    .replace(/\d*[<>]{1,3}&?\s*[^\s<>]+/g, " ") // redirections
    .split(/\s+/)
    .map((w) => w.replace(/["']/g, ""))
    .filter(Boolean);
  while (words.length && BEFORE.test(words[0])) words.shift();
  const program = words.shift();
  const dirs = [];
  if (program === "git")
    while (words[0]?.startsWith("-")) {
      const option = words.shift();
      const value = WITH_VALUE.test(option) ? words.shift() : undefined;
      if (option === "-C" && value) dirs.push(value);
    }
  return { program, verb: words.shift(), args: words, dirs };
}

const git = (dir, ...args) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });

/** The new branch's name in `checkout -b`, `switch -c`, `worktree add -b`; undefined when none is created. */
function createdBy({ args }) {
  const at = args.findIndex((a) => /^(?:-[bBcC]|--create|--force-create|--orphan)$/.test(a));
  return at >= 0
    ? args[at + 1]
    : /^--(?:create|force-create|orphan)=(.+)/.exec(args.find((a) => /^--\w[\w-]*=/.test(a)))?.[1];
}

/** The `claude/…` branch a command creates or pushes. Follows `cd`, `git -C` and a switch or rename before it. */
function claudeBranch(commands, cwd) {
  const on = new Map(); // branch per folder, as far as this command changes it
  const current = (dir) => {
    if (!on.has(dir)) on.set(dir, git(dir, "branch", "--show-current").stdout?.trim());
    return on.get(dir);
  };
  let here = cwd;
  for (const command of commands) {
    const { program, verb, args, dirs } = command;
    if (program === "cd" && verb) here = resolve(here, verb);
    if (program === "gh" && verb === "api" && args.some((a) => /\/git\/refs$/.test(a))) {
      const ref = args.map((a) => /^(?:-[fF]|--(?:raw-)?field=)?ref=(.+)/.exec(a)?.[1]).find(Boolean);
      if (ref && isClaude(branchName(ref))) return branchName(ref);
    }
    if (program !== "git") continue;
    const dir = dirs.reduce((d, next) => resolve(d, next), here);
    const named = args.filter((a) => !a.startsWith("-"));
    if (["checkout", "switch", "worktree"].includes(verb)) {
      const created = createdBy(command);
      if (isClaude(created)) return created;
      if (verb === "worktree") continue;
      const to = created ?? (named.length === 1 && !args.includes("--") ? named[0] : undefined);
      if (created || (to && git(dir, "show-ref", "--verify", "--quiet", `refs/heads/${to}`).status === 0))
        on.set(dir, to);
    } else if (verb === "branch") {
      if (args.some((a) => /^(?:-[mMcC]|--move|--copy)$/.test(a))) {
        const to = named[named.length - 1];
        if (isClaude(to)) return to;
        const moves = args.some((a) => /^(?:-[mM]|--move)$/.test(a));
        if (moves && (named.length === 1 || named[0] === current(dir))) on.set(dir, to);
      } else if (!args.some((a) => /^(?:-[dDlarv]+|--(?:delete|list|all|remotes|contains|merged))/.test(a)))
        if (isClaude(named[0])) return named[0];
    } else if (verb === "push" && !args.some((a) => a === "-d" || a === "--delete")) {
      const refs = named.slice(1);
      for (const ref of refs.length ? refs : ["HEAD"]) {
        const [from, to = from] = ref.replace(/^\+/, "").split(":");
        if (!from) continue; // `:branch` deletes it
        // `HEAD`, `@` and what only the shell knows stand for the current branch.
        const branch = /^(?:HEAD|@)$|\$/.test(to) ? current(dir) : branchName(to);
        if (isClaude(branch)) return branch;
      }
    }
  }
  return undefined;
}

const publishes = ({ program, verb, args }) =>
  (program === "git" && GIT_TEXTS.has(verb)) ||
  (program === "gh" && GH_TEXTS.test(`${verb} ${args.find((a) => !a.startsWith("-"))}`));

/** Why this command may not run; undefined when it credits nobody. A text it cannot read counts as a reason. */
export function creditIn(typed, cwd) {
  const read = expandVariables(readCommand(typed)).replace(/\d*[<>]&\d*-?|&>{1,2}/g, " ");
  const commands = read.split(/[;&|\n()]+/).map(parse);
  const branch = claudeBranch(commands, cwd);
  if (branch) return `this command creates or pushes the branch ${branch}`;

  const command = expandVariables(typed);
  if (!commands.some(publishes) && !writesApi(command)) return undefined;
  // Here-documents can be anyone's text: a message, or a file that is sent next.
  const documents = [];
  const lines = command.replace(HEREDOC, (_, _quote, name, after, body) => {
    documents.push(body);
    return `<<${name}${after}`;
  });
  const parts = lines.match(COMMAND) ?? [];
  const sent = parts.filter((c) => writesApi(c) || readCommand(c).split(/[()]/).map(parse).some(publishes));
  // Quotes this simple reading takes wrong (an apostrophe in a comment): the whole command counts.
  const texts = sent.length ? sent : [lines];
  const files = texts.flatMap((c) => [
    ...messageFiles(c).files,
    ...[...readCommand(c).matchAll(/(?:\$\(\s*(?:cat\s+|<\s*)|\s<\s*)(["']?)([^\s"'<>()|;&]+)\1/g)].map(
      (m) => m[2],
    ),
  ]);
  // `cat file | git commit -F -`
  if (texts.some((c) => /\s(?:-F|--\w+(?:-file)?)[\s=]+-(?=\s|$)|=@-/.test(c)))
    for (const c of parts) files.push(...(/^\s*cat\s+([^<>]+)$/.exec(c)?.[1].trim().split(/\s+/) ?? []));
  for (const f of new Set(files)) {
    const content = readMessageFile(f.replace(/["']/g, ""), cwd, command);
    if (content === undefined) return unreadable(f);
    texts.push(content);
  }
  const all = [...texts, ...documents].join("\n");
  const credit = CREDITS.map((c) => all.match(c)?.[0]).find(Boolean);
  return credit && `this command's text credits Claude ("${credit.trim()}")`;
}
