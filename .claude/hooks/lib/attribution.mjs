// What credits Claude in a git or gh command: lines and links in the texts it publishes, and `claude/…` branches it
// creates or pushes. For owners who switched attribution off (FACTORY_ATTRIBUTION=off).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import { expandVariables, QUOTE, readCommand } from "./command.mjs";
import { isInside } from "./home.mjs";
import { COMMAND, messageFiles, readMessageFile, unreadable, writesApi } from "./message.mjs";

/** A text that only talks about Claude or Claude Code matches none of these. In a JSON file line ends are `\n`. */
const CREDITS = [
  /co-authored-by:[^\n\\<"']{0,200}\bclaude\b/i,
  /\bnoreply@anthropic\.com\b/i,
  /\buser\.name=["']?claude\b/i,
  /\bclaude-session:\s*(?:https?:|\w+_\w)/i,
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
const SHELL = String.raw`(?:(?:ba|z|da)?sh\s+-\w*c|eval)\s+["']`;
/** A quoted text that a shell gets to run, also behind another program (`xargs bash -c '…'`). */
const SHELL_TEXT = new RegExp(String.raw`(?:^|[\s/])${SHELL}${QUOTE.source}`);
/** A text that starts a shell itself: `ssh host "bash -c '…'"`. */
const HOLDS_SHELL = new RegExp(String.raw`\b${SHELL}`);
/** Programs that run what they are given or read. */
const RUNS_TEXT = /^(?:\S*\/)?(?:(?:ba|z|da)?sh|eval|ssh|xargs)$/;
/** Programs that only print, store or look for the words they get. */
const ONLY_WORDS = /^(?:echo|printf|cat|tee|e?grep|rg)$/;
/** A folder that was not read in full: `$(…)`, or a name with spaces. */
const UNCLEAR = /\$(?![\w{])|\btext\b/;
/** Words before the command itself: `then git …`, `env A=b git …`. */
const BEFORE = /^(?:then|do|else|elif|if|while|until|time|command|exec|env|nohup|sudo|!|\{|\w+=.*)$/;
/** Options of git itself that take the next word. */
const WITH_VALUE = /^(?:-[cC]|--(?:git-dir|work-tree|namespace))$/;
const isClaude = (branch) => branch?.startsWith("claude/");
const branchName = (ref) => ref.replace(/^refs\/heads\//, "");

/** The words of one simple command, as `{ program, verb, args, dirs }`; git's own options are taken off. */
function parse(command) {
  const words = command
    .replace(/\d*[<>]{1,3}&?\s*[^\s<>]+/g, " ") // redirections
    .split(/\s+/)
    .map((w) => w.replace(QUOTE, "").replace(/["']/g, ""))
    .filter(Boolean);
  while (words.length && (BEFORE.test(words[0]) || words[0] === "timeout"))
    if (words.shift() === "timeout") {
      // Its options and how long: `-k 5 60`, `-s KILL 2m`, `$LIMIT`.
      while (/^(?:[-$]|[\d.]+[smhd]?$|(?:SIG)?[A-Z]+$)/.test(words[0] ?? "")) words.shift();
    }
  const program = words.shift();
  const dirs = [];
  if (program === "git")
    while (words[0]?.startsWith("-")) {
      const option = words.shift();
      const value = WITH_VALUE.test(option) ? words.shift() : undefined;
      if (option === "-C" && value) dirs.push(value);
    }
  const repo = program === "gh" ? words.findIndex((w) => w === "-R" || w === "--repo") : -1;
  if (repo >= 0) words.splice(repo, 2);
  return { program, verb: words.shift(), args: words, dirs };
}

const publishes = ({ program, verb, args }) =>
  (program === "git" && GIT_TEXTS.has(verb)) ||
  (program === "gh" && GH_TEXTS.test(`${verb} ${args.find((a) => !a.startsWith("-"))}`));

/** The simple commands of a command, in order, each with what it gives another shell to run (`nested`). */
function commandsIn(typed) {
  const quotes = [];
  const read = expandVariables(readCommand(typed, "command", quotes)).replace(/\d*[<>]&\d*-?|&>{1,2}/g, " ");
  const written = read.split(/[;&|\n()]+/);
  const commands = written.map(parse);
  const onlyWords = (c) =>
    ONLY_WORDS.test(c.program) || publishes(c) || (c.program === "gh" && c.verb === "api");
  // Words stay words, unless something here may run them: `echo "bash -c '…'" | sh`.
  const runs = commands.some(
    (c) => !ONLY_WORDS.test(c.program) && [c.program, c.verb, ...c.args].some((w) => RUNS_TEXT.test(w)),
  );
  return commands.map((c, i) => {
    if (onlyWords(c) && !runs) return { ...c, nested: [] };
    const direct = SHELL_TEXT.exec(written[i])?.[1];
    const given = [...written[i].matchAll(QUOTE)].map((m) => m[1]);
    const nested = given.filter((n) => n === direct || HOLDS_SHELL.test(quotes[n])).map((n) => quotes[n]);
    return { ...c, nested };
  });
}

const git = (dir, ...args) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });

/** The new branch's name in `checkout -b`, `switch -c`, `worktree add -b`; undefined when none is created. */
function createdBy({ args }) {
  const at = args.findIndex((a) => /^(?:-[bBcC]|--create|--force-create|--orphan)$/.test(a));
  return at >= 0
    ? args[at + 1]
    : /^--(?:create|force-create|orphan)=(.+)/.exec(args.find((a) => /^--\w[\w-]*=/.test(a)))?.[1];
}

/** The branch names a `gh pr create` or a writing `gh api` call gives as head or as new ref. */
function branchesSent({ verb, args }) {
  if (verb === "pr") {
    // `new` is the same command; a variable may stand for it.
    if (!args.some((a) => /^(?:create|new)$/.test(a)) && !args[0]?.startsWith("$")) return [];
    return args.flatMap((a, i) =>
      /^(?:--head|-H)$/.test(args[i - 1]) ? [a] : (/^(?:--head=|-H=?)(.+)/.exec(a)?.[1] ?? []),
    );
  }
  if (verb !== "api" || !writesApi(`gh api ${args.join(" ")}`)) return [];
  const key = args.some((a) => /\/git\/refs$/.test(a)) ? "(?:head|ref)" : "head";
  const field = new RegExp(`^(?:-[fF]|--(?:raw-)?field=)?${key}=(.+)`);
  return args.flatMap((a) => field.exec(a)?.[1] ?? []);
}

/**
 * The `claude/…` branch a command creates or pushes. Follows `cd`, `git -C`, nested shells, and a switch, rename or new
 * worktree before it. `cwd`: the session's folder, `here`: where the commands start, `on`: the branch per folder, as
 * far as the commands before changed it.
 */
function claudeBranch(commands, cwd, here = cwd, on = new Map()) {
  const folder = (from, word) =>
    resolve(
      from,
      word.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, homedir()).replace(/^\$(?:PWD|\{PWD\})/, here),
    );
  /** The worktree a command before this one adds, when `dir` is in it. */
  const added = (dir) => [...on.keys()].find((f) => !UNCLEAR.test(f) && !existsSync(f) && isInside(f, dir));
  const current = (dir) => {
    if (!on.has(dir)) {
      const worktree = added(dir);
      if (worktree) return on.get(worktree);
      const r = git(dir, "branch", "--show-current");
      // No repository: left in a subshell, or the folder was read wrong. The session's own branch counts.
      if (r.status !== 0) return dir === cwd ? undefined : current(cwd);
      on.set(dir, r.stdout.trim());
    }
    return on.get(dir);
  };
  for (const command of commands) {
    const { program, verb, args, dirs, nested } = command;
    for (const text of nested) {
      const inner = claudeBranch(commandsIn(text), cwd, here, on);
      if (inner) return inner;
    }
    if (program === "cd" && verb) {
      const to = folder(here, verb);
      if (existsSync(to) || added(to)) here = to;
    }
    if (program === "gh") {
      const sent = branchesSent(command).map((name) => branchName(name.replace(/^[^:]*:/, ""))); // `owner:branch`
      const found = sent.find(isClaude);
      if (found) return found;
    }
    if (program !== "git") continue;
    const dir = dirs.reduce((d, next) => resolve(d, next), here);
    const named = args.filter((a) => !a.startsWith("-"));
    if (["checkout", "switch", "worktree"].includes(verb)) {
      const created = createdBy(command);
      if (isClaude(created)) return created;
      if (verb === "worktree") {
        if (args[0] !== "add") continue;
        const [path, from] = args.filter(
          (a, i) => i && !a.startsWith("-") && !/^(?:-[bB]|--reason)$/.test(args[i - 1]),
        );
        // Without a name git takes the folder's.
        if (path && !UNCLEAR.test(path) && !existsSync(folder(dir, path)))
          on.set(folder(dir, path), created ?? from ?? basename(path));
        continue;
      }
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
      if (!refs.length && args.includes("--tags")) continue;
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

/** Why this command may not run; undefined when it credits nobody. A text it cannot read counts as a reason. */
export function creditIn(typed, cwd) {
  const branch = claudeBranch(commandsIn(typed), cwd);
  return branch ? `this command creates or pushes the branch ${branch}` : creditInTexts(typed, cwd);
}

/** The same for the texts it publishes. */
function creditInTexts(typed, cwd) {
  const commands = commandsIn(typed);
  // What another shell gets to run is a command too.
  for (const text of commands.flatMap((c) => c.nested)) {
    const inner = creditInTexts(text, cwd);
    if (inner) return inner;
  }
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
