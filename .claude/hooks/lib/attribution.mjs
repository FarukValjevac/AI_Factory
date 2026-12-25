// What credits Claude in a git or gh command: lines and links in the texts it publishes, and `claude/…` branches it
// creates or pushes. For owners who switched attribution off (FACTORY_ATTRIBUTION=off).
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, relative, resolve } from "node:path";
import { expandVariables, QUOTE, readCommand } from "./command.mjs";
import { existingDir, isInside } from "./home.mjs";
import { COMMAND, endsDocument, messageFiles, readMessageFile, unreadable, writesApi } from "./message.mjs";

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
/** A shell as the program itself: `bash`, `/bin/sh`. */
const IS_SHELL = /^(?:\S*\/)?(?:ba|z|da)?sh$/;
/** The mark of a here-document that is the standard input: `<<'E'`, but not `3<<'E'` and not `<<<`. */
const STDIN_DOCUMENT = new RegExp(String.raw`(?<![1-9<])<<-?[ \t]*[^\s<>\uE000]+${QUOTE.source}`, "g");
/** Programs that only print, store or look for the words they get. */
const ONLY_WORDS = /^(?:echo|printf|cat|tee|e?grep|rg)$/;
/**
 * What makes a command not plain: a bracket or variable, a list in the background, a `claude/…` name, another repository
 * than the folder's, a `cd` in a pipe or after `||`, a word that hides or repeats commands, and `-` for "the one before".
 */
const NOT_PLAIN = new RegExp(
  [
    String.raw`[$(){}\x60]|(?<!&)&(?!&)|(?<!\.)claude/|GIT_DIR|--git-dir`,
    String.raw`\|\s*[^;&|\n]*\bcd\b|\bcd\b[^;&|\n]*\|`,
    String.raw`(?:^|[\s;&|])(?:case|if|for|while|until|select|function|pushd|popd|eval|builtin|command|source|-)(?=[\s;&|]|$)`,
  ].join("|"),
);
/**
 * What may stand beside a new worktree on a `claude/…` branch and a push: commands that leave the shell's folder and the
 * session's branch as they are. A list of what is known, because the ways to hide a `cd` or a switch have no end.
 */
const BESIDE_WORKTREE = new RegExp(
  String.raw`^\s*(?:$|(?:${[
    "cd|ls|echo|printf|cat|head|tail|grep|sleep|true",
    String.raw`(?:npm|pnpm|yarn)\s+(?:ci|i|install|test|run)`,
    String.raw`git\s+(?:push|worktree\s+(?:add|list))`,
    String.raw`git\s+(?:-C\s+[^\s-]\S*\s+)?(?:status|log|diff|show|fetch|add|commit)`,
  ].join("|")})(?=\s|$))`,
);
/** A folder as it is written, so not `text`: a name with spaces. */
const LITERAL = /^(?!-|.*\btext\b)(?:~\/)?[\w./@+:,=%-]+$/;
/** Shells inside shells are read this deep; each level is read again with the one around it. */
const MAX_DEPTH = 6;
class TooDeep extends Error {}
/** What a command that is nested deeper may not hold: a push, a commit, a new branch or a GitHub write. */
const LOOKS_WRITING =
  /\bgit\b[\s\S]*\b(?:push|commit|commit-tree|tag|merge|notes|branch|checkout|switch|worktree)\b|\bgh\b/;
/** Words before the command itself: `then git …`, `env A=b git …`. */
const BEFORE = /^(?:then|do|else|elif|if|while|until|time|command|exec|env|nohup|sudo|!|\{|\w+=.*)$/;
/** Options of a shell that take the next word: `-euo pipefail`. */
const SHELL_WITH_VALUE = /^(?:[-+]\w*[oO]|--(?:rcfile|init-file))$/;
/** `git checkout -t origin/x`, also with other short options that take no value. */
const TRACKS = /^(?:-[qfmld]*t[qfmld]*|--track(?:=.*)?)$/;
/** Also shortened, as git takes them: `--al`, `--mirr`. */
const EVERY_BRANCH = /^--(?:all?|b[a-z]*|m[a-z]*)$/;
/** Options of git itself that take the next word. */
const WITH_VALUE = /^(?:-[cC]|--(?:git-dir|work-tree|namespace))$/;
const isClaude = (branch) => branch?.startsWith("claude/");
const branchName = (ref) => ref.replace(/^refs\/heads\//, "");

/** The words of one simple command, as `{ program, verb, args, dirs, text }`; git's own options are taken off. */
function parse(command) {
  const words = command
    .replace(/\d*[<>]{1,3}&?\s*[^\s<>]+/g, " ") // redirections
    .split(/\s+/)
    .map((w) => w.replace(QUOTE, "").replace(/["']/g, ""))
    .filter(Boolean);
  let at = 0; // counts up, because taking words off the front of a very long command one by one is slow
  while (at < words.length && (BEFORE.test(words[at]) || words[at] === "timeout"))
    if (words[at++] === "timeout") {
      // Its options and how long: `-k 5 60`, `-s KILL 2m`, `$LIMIT`.
      while (/^(?:[-$]|[\d.]+[smhd]?$|(?:SIG)?[A-Z]+$)/.test(words[at] ?? "")) at++;
    }
  const program = words[at++];
  const dirs = [];
  if (program === "git")
    while (words[at]?.startsWith("-")) {
      const option = words[at++];
      const value = WITH_VALUE.test(option) ? words[at++] : undefined;
      if (option === "-C" && value) dirs.push(value);
    }
  const rest = words.slice(at);
  const repo = program === "gh" ? rest.findIndex((w) => w === "-R" || w === "--repo") : -1;
  if (repo >= 0) rest.splice(repo, 2);
  return { program, verb: rest.shift(), args: rest, dirs, text: command };
}

const publishes = ({ program, verb, args }) =>
  (program === "git" && GIT_TEXTS.has(verb)) ||
  (program === "gh" && GH_TEXTS.test(`${verb} ${args.find((a) => !a.startsWith("-"))}`));

/**
 * The parts between separators as commands. A command goes on after its `$(…)` (`gh pr create --body "$(cat f)" --head x`),
 * so that part counts twice: as its words and, as it may hold more, alone.
 */
function joined(written, separators) {
  const whole = [...written];
  const open = []; // for each open bracket: the command that `$(` or `<(` is a word of
  let current; // the command the part before belongs to, while its `$(` can still follow
  written.forEach((part, i) => {
    for (const c of separators[i]) {
      if (c === "(") open.push(current);
      current = c === ")" ? open.pop() : undefined;
    }
    if (current !== undefined) whole[current] = whole[current].replace(/[<>]$/, "$") + part;
    current = /[$<>]$/.test(part) ? (current ?? i) : undefined;
  });
  return whole.map(parse);
}

/** The command as a shell reads it, with its own variables filled in and without `2>&1` and the like. */
const readShell = (typed, quotes) =>
  expandVariables(readCommand(typed, "command", quotes)).replace(/\d*[<>]&\d*-?|&>{1,2}/g, " ");

/** Whether the command is a shell that reads its script from the standard input: no `-c` and no script file. */
function readsScript({ program, verb, args }) {
  const words = [program, verb, ...args];
  // Behind options of `sudo` or `env` the shell comes later: `sudo -u me bash`.
  const at = program?.startsWith("-") ? words.findIndex((w) => IS_SHELL.test(w)) : 0;
  if (!IS_SHELL.test(words[at] ?? "")) return false;
  for (let i = at + 1; i < words.length; i++) {
    const word = words[i] ?? "";
    if (/^-\w*c/.test(word)) return false;
    if (/^-\w*s/.test(word)) return true;
    if (SHELL_WITH_VALUE.test(word)) i++;
    else if (word && !/^[-+]/.test(word)) return word === "/dev/stdin";
  }
  return true;
}

/**
 * The simple commands of a command, in order, each with what it gives another shell to run (`nested`); `documents` are
 * those of them that come from a here-document.
 */
function commandsIn(typed) {
  const quotes = [];
  const read = readShell(typed, quotes);
  const written = read.split(/[;&|\n()]+/);
  const separators = ["", ...(read.match(/[;&|\n()]+/g) ?? [])];
  const commands = joined(written, separators);
  const onlyWords = (c) =>
    ONLY_WORDS.test(c.program) || publishes(c) || (c.program === "gh" && c.verb === "api");
  // Words stay words, unless something here may run them: `echo "bash -c '…'" | sh`.
  const runs = commands.some(
    (c) => !ONLY_WORDS.test(c.program) && [c.program, c.verb, ...c.args].some((w) => RUNS_TEXT.test(w)),
  );
  return commands.map((c, i) => {
    if (onlyWords(c) && !runs) return { ...c, nested: [], documents: [] };
    const direct = SHELL_TEXT.exec(written[i])?.[1];
    const given = [...written[i].matchAll(QUOTE)].map((m) => m[1]);
    const scripts = readsScript(c) ? [...c.text.matchAll(STDIN_DOCUMENT)].map((m) => m[1]) : [];
    const nested = given.filter((n) => !scripts.includes(n) && (n === direct || HOLDS_SHELL.test(quotes[n])));
    const documents = scripts.map((n) => quotes[n]);
    return { ...c, nested: [...nested.map((n) => quotes[n]), ...documents], documents };
  });
}

/** The folder and the branch (or commit) of a `git worktree add`; empty for any other command. */
const worktreeAdded = ({ program, verb, args }) =>
  program === "git" && verb === "worktree" && args[0] === "add"
    ? args.filter((a, i) => i && !a.startsWith("-") && !/^(?:-[bB]|--reason)$/.test(args[i - 1]))
    : [];

/** Whether it is certain in which folder each part runs: literal folders and nothing of NOT_PLAIN, nested shells too. */
function isPlain(typed, depth = 0) {
  if (depth > MAX_DEPTH) throw new TooDeep();
  return (
    !NOT_PLAIN.test(readShell(typed).replace(/["']/g, "")) &&
    commandsIn(typed).every(
      ({ program, verb, dirs, nested }) =>
        program !== "." &&
        (program === "cd" ? [verb ?? ""] : dirs).every((d) => LITERAL.test(d)) &&
        nested.every((text) => isPlain(text, depth + 1)),
    )
  );
}

const git = (dir, ...args) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });

/** The new branch's name in `checkout -b`, `switch -c`, `worktree add -b`; undefined when none is created. */
function createdBy({ args }) {
  const at = args.findIndex((a) => /^(?:-[bBcC]|--create|--force-create|--orphan)$/.test(a));
  return at >= 0
    ? args[at + 1]
    : /^--(?:create|force-create|orphan)=(.+)/.exec(args.find((a) => /^--\w[\w-]*=/.test(a)))?.[1];
}

/** The `claude/…` branch that `checkout -t origin/claude/x` makes from the remote's one and goes to. */
function trackedBy({ args }, from) {
  const name = args.some((a) => TRACKS.test(a))
    ? from?.replace(/^(?:refs\/)?(?:remotes\/)?[^/]+\//, "")
    : undefined;
  return isClaude(name) ? name : undefined;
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

const currentBranch = (dir) => {
  const r = git(dir, "branch", "--show-current");
  return r.status === 0 ? r.stdout.trim() : undefined;
};
/** The path with symlinks resolved, as far as it exists. */
const realPath = (path) => {
  const dir = existingDir(path);
  return resolve(realpathSync(dir), relative(dir, path));
};
/** The repository a folder belongs to, the same for all its worktrees. */
const repository = (dir) => {
  const r = git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir");
  return r.status === 0 ? r.stdout.trim() : undefined;
};
const isBranch = (dir, name) =>
  git(dir, "show-ref", "--verify", "--quiet", `refs/heads/${name}`).status === 0 ||
  // Not here yet: from the remote.
  (isClaude(name) && !existsSync(resolve(dir, name)));

/**
 * Whether every push of the command certainly runs in the session's folder, on the branch that is not a `claude/…` one,
 * while the command adds a worktree on such a branch elsewhere.
 */
function staysHome(typed, cwd) {
  if (!/worktree[\s\S]*claude\//.test(typed) || typed.includes("\\")) return false;
  if (NOT_PLAIN.test(readShell(typed).replace(/["']/g, "").replaceAll("claude/", ""))) return false;
  const stays = commandsIn(typed).every((command) => {
    if (!BESIDE_WORKTREE.test(command.text) || command.nested.length) return false;
    if (command.program === "cd") return resolve(cwd, command.verb ?? "..") === cwd;
    const { args, verb } = command;
    if (command.program !== "git" || verb !== "worktree" || args[0] !== "add") return true;
    const [path] = worktreeAdded(command);
    return (
      LITERAL.test(path ?? "") &&
      !path.startsWith("~") &&
      !isInside(realPath(resolve(cwd, path)), realPath(cwd))
    );
  });
  if (!stays) return false;
  const branch = currentBranch(cwd);
  return branch !== undefined && !isClaude(branch);
}

/**
 * The `claude/…` branch a command creates or pushes. Follows `cd`, `git -C`, nested shells, and a switch or rename
 * before it. The folder of a worktree that the command adds only counts in a `plain` command; in any other, the
 * session's own branch and the `claude/…` branches it went to (`names`) count from then on (`adds`), unless it `stays` in
 * the session's folder. `cwd`: the session's folder. `here`: the folders the commands may run in. `on`: the branch per
 * folder, as far as the commands changed it. `behind`: the `claude/…` branches it switched away from.
 */
function claudeBranch(commands, known, here = [known.cwd], depth = 0) {
  if (depth > MAX_DEPTH) throw new TooDeep();
  const { cwd, plain, stays, on, names, behind, worktrees } = known;
  const added = (dir) => [...worktrees].find((w) => isInside(w, dir));
  const atHome = (path) => path.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, homedir());
  /** Where `cd path` leads; it stays where it is when that folder does not exist. */
  const go = (dir, path) => {
    const to = resolve(dir, atHome(path).replace(/^\$(?:PWD|\{PWD\})(?=\/|$)/, "."));
    if (existsSync(to) || added(to)) return to;
    return added(dir) ? existingDir(to) : dir;
  };
  const current = (written) => {
    const dir = added(written) ?? written;
    if (!on.has(dir)) {
      const branch = currentBranch(dir);
      // No repository: left in a subshell, or the folder was read wrong. The session's own branch counts.
      if (branch === undefined) return dir === cwd ? undefined : current(cwd);
      on.set(dir, branch);
    }
    return on.get(dir);
  };
  const change = (dir, branch) => on.set(added(dir) ?? dir, branch);
  /** The branch after a switch to one that only the shell knows. */
  const guess = (dir) => [current(dir), currentBranch(dir), ...names].find(isClaude) ?? current(dir);
  const pushedFrom = (dirs) =>
    [...dirs.map(current), ...(known.adds && !plain && !stays ? [current(cwd), ...names] : [])].find(
      isClaude,
    );
  /** Whether a push there may take the session's branches along: not in another repository. */
  const sharesBranches = (dir) => {
    if (dir === cwd || added(dir)) return true;
    const theirs = repository(dir);
    return !theirs || theirs === repository(cwd);
  };

  for (const command of commands) {
    const { program, verb, args, dirs, nested, documents } = command;
    for (const text of nested) {
      // Where it is not certain that the shell runs in `here`, its switches change nothing for the commands after it;
      // those in a here-document never do.
      const start = plain ? here : [...here, cwd];
      const inside = plain && !documents.includes(text) ? known : { ...known, on: new Map(on) };
      const inner = claudeBranch(commandsIn(text), inside, [...new Set(start)], depth + 1);
      if (inner) return inner;
    }
    if (program === "cd" && verb) here = here.map((dir) => go(dir, verb));
    if (program === "gh") {
      const sent = branchesSent(command).map((name) => branchName(name.replace(/^[^:]*:/, ""))); // `owner:branch`
      const found = sent.find(isClaude);
      if (found) return found;
    }
    if (program !== "git") continue;
    const at = here.map((dir) => dirs.reduce((d, next) => resolve(d, atHome(next)), dir));
    const named = args.filter((a) => !a.startsWith("-"));
    if (["checkout", "switch", "worktree"].includes(verb)) {
      const created = createdBy(command);
      if (isClaude(created)) return created;
      if (verb === "worktree") {
        if (args[0] !== "add") continue;
        const [path, from] = worktreeAdded(command);
        known.adds = true;
        if (!created && isClaude(from)) names.add(from);
        const worktree = path && resolve(at[0], atHome(path));
        if (plain && LITERAL.test(path) && !existsSync(worktree)) {
          worktrees.add(worktree);
          on.set(worktree, created ?? from ?? basename(path)); // without a name git takes the folder's
        }
        continue;
      }
      const only = named.length === 1 && !args.includes("--") ? named[0] : undefined;
      const made = created ?? trackedBy(command, only);
      const to = made ?? (args.includes("-") ? "-" : only);
      for (const dir of to ? at : []) {
        const branch = !made && /^-$|\$|^@\{/.test(to) ? guess(dir) : to;
        if (!made && branch === to && !isBranch(dir, to)) continue;
        if (isClaude(current(dir))) behind.add(current(dir));
        change(dir, branch);
        if (isClaude(branch)) names.add(branch);
      }
    } else if (verb === "branch") {
      if (args.some((a) => /^(?:-[mMcC]|--move|--copy)$/.test(a))) {
        const to = named[named.length - 1];
        if (isClaude(to)) return to;
        const moves = args.some((a) => /^(?:-[mM]|--move)$/.test(a));
        for (const dir of moves ? at : [])
          if (named.length === 1 || named[0] === current(dir)) change(dir, to);
      } else if (!args.some((a) => /^(?:-[dDlarv]+|--(?:delete|list|all|remotes|contains|merged))/.test(a)))
        if (isClaude(named[0])) return named[0];
    } else if (verb === "push" && !args.some((a) => a === "-d" || a === "--delete")) {
      if (args.some((a) => EVERY_BRANCH.test(a))) {
        // The branches of all worktrees go along, from whichever of them it runs.
        const others = at.some(sharesBranches) ? [current(cwd), ...names, ...behind] : [];
        const branch = [...at.map(current), ...others].find(isClaude);
        if (branch) return branch;
      }
      const refs = named.slice(1);
      if (!refs.length && args.includes("--tags")) continue;
      for (const ref of refs.length ? refs : ["HEAD"]) {
        const [from, to = from] = ref.replace(/^\+/, "").split(":");
        if (!from) continue; // `:branch` deletes it
        // `HEAD`, `@` and what only the shell knows stand for the current branch.
        const branch = /^(?:HEAD|@)$|\$/.test(to) ? pushedFrom(at) : branchName(to);
        if (isClaude(branch)) return branch;
      }
    }
  }
  return undefined;
}

/** Why this command may not run; undefined when it credits nobody. A text it cannot read counts as a reason. */
export function creditIn(typed, cwd) {
  try {
    const known = {
      cwd: resolve(cwd),
      plain: isPlain(typed),
      stays: staysHome(typed, resolve(cwd)),
      on: new Map(),
      names: new Set(),
      behind: new Set(),
      worktrees: new Set(),
    };
    const branch = claudeBranch(commandsIn(typed), known);
    return branch ? `this command creates or pushes the branch ${branch}` : creditInTexts(typed, cwd);
  } catch (error) {
    if (!(error instanceof TooDeep)) throw error;
    return LOOKS_WRITING.test(typed.replace(/["'\\]/g, ""))
      ? "this command nests shells too deep to check what it publishes"
      : undefined;
  }
}

/** The same for the texts it publishes. */
function creditInTexts(typed, cwd, depth = 0) {
  if (depth > MAX_DEPTH) throw new TooDeep();
  const commands = commandsIn(typed);
  // What another shell gets to run is a command too.
  for (const text of commands.flatMap((c) => c.nested)) {
    const inner = creditInTexts(text, cwd, depth + 1);
    if (inner) return inner;
  }
  const command = expandVariables(typed);
  if (!commands.some(publishes) && !writesApi(command)) return undefined;
  // Here-documents can be anyone's text: a message, or a file that is sent next.
  const documents = [];
  const lines = endsDocument(command)
    ? command.replace(HEREDOC, (_, _quote, name, after, body) => {
        documents.push(body);
        return `<<${name}${after}`;
      })
    : command;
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
