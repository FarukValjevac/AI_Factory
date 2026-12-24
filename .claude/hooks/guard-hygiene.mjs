#!/usr/bin/env node
// PreToolUse(Bash|Edit|Write|MultiEdit|NotebookEdit): the factory stays invisible in the projects it builds
// (lesson 42). Blocks (exit 2), in a project but not in the factory's own checkout or a factory home:
//   - git commit/tag/branch creation and gh pr/issue/repo/release/api writes whose text (message, title, body, branch
//     name, or the file a -F/--body-file names) mentions the factory, its roles, notes, cards or the owner's channel;
//   - Write/Edit of a project file whose new text names the factory itself (a narrow list, so code such as
//     createFactory passes).
// Fails closed for those commands: a message file it cannot read blocks the command.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { homedir } from "node:os";
import { expandVariables } from "./lib/command.mjs";
import { guardsApply, homesBase, isFactoryRepo, isInside, projectRoot } from "./lib/home.mjs";
import { noteTrouble } from "./lib/note.mjs";

/** Words that reveal the factory in commit messages, branch names, PRs and issues. */
export const COMMAND_TERMS =
  /\bfactory\b|ai-factory|decision[ -]cards?\b|\bkickoff\b|run-issue|\bclerk\b|implementer agent|lead agent|telegram|\.factory\b/i;
const COMMAND_TERMS_CASED = /\bFACTORY_/;
/** Names that only the factory uses, for file contents. */
export const CONTENT_TERMS =
  /ai[ -]factory|\.factory\/|\bFACTORY_[A-Z]|factory\.mjs|decision cards?\b|kickoff\.md|run-issue/i;

/** git and gh commands that write text others see in the project. */
const WRITES_TEXT =
  /\bgit\s+(?:-C\s+\S+\s+)?(?:commit|tag|checkout\s+-[bB]|switch\s+(?:-[cC]|--create)|branch(?!\s+(?:-d|-D|--delete|--list|-l|-a|-r|--show-current|-v)\b))\b|\bgh\s+(?:pr\s+(?:create|edit|comment|review)|issue\s+(?:create|edit|comment)|repo\s+edit|release\s+(?:create|edit))\b/;
/** `gh api` writes when it sends fields or a body, unless the call says GET; in a cloud session it is the only way. */
const API_FIELDS =
  /\s(?:-[fF]["'\s=\w]|(?:--field|--raw-field|--input)[\s=])|\s(?:-X|--method)[\s=]*["']?(?:POST|PATCH|PUT)\b/i;
const API_GET = /\s(?:-X|--method)[\s=]*["']?GET\b/i;
const FILE_ARG =
  /(^|\s)(?:-F|--file|--body-file|--notes-file|--field|--input)(?:\s+|=)("[^"]*"|'[^']*'|[^\s;&|)]+)/g;

function block(reason) {
  process.stderr.write(
    `Blocked: ${reason}. Nothing of the factory may be visible in this project: no mention of the factory, its ` +
      "roles, jobs, notes, decision cards or the owner's channel in code, comments, docs, commits, branch names, " +
      "pull requests or issues. Write it as a regular developer of this project would.\n",
  );
  process.exit(2);
}

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8") || "{}");
} catch {
  process.exit(0); // not a tool call this hook can read
}
if (!guardsApply(input)) process.exit(0);
noteTrouble("guard-hygiene", input);
const cwd = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
/** The nearest existing folder of a path (a file may not exist yet). */
function existingDir(p) {
  let d = p;
  while (!existsSync(d) && dirname(d) !== d) d = dirname(d);
  return d;
}
/** The path with symlinks resolved as far as it exists (/var → /private/var on macOS, as git reports it). */
function real(p) {
  const d = existingDir(resolve(p));
  return join(realpathSync(d), relative(d, resolve(p)));
}
const homes = [process.env.FACTORY_HOME, homesBase()].filter(Boolean).map(real);
const inHome = (p) => homes.some((h) => isInside(h, real(p)));

/** Claude Code's own folder (memory, plans) belongs to the owner's machine, not to a project. */
const inClaude = (p) => isInside(real(join(homedir(), ".claude")), real(p));

/** One simple command: everything up to a separator outside quotes. */
const COMMAND = /(?:'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]|[^'"\\\n;&|])+/g;
const HOME_PATH = /["']?[^\s"']*\/ai-factory\/projects(?:\/[^\s"']*)?["']?/g;
/** Drops factory home paths from plain file commands next to a git or gh call: those commands publish nothing. */
const withoutFileCommands = (cmd) =>
  cmd.replace(COMMAND, (c) =>
    /^\s*(?:rm|ls|cd|mkdir|test)\s[^`$<>]*$/.test(c) ? c.replace(HOME_PATH, "") : c,
  );

/**
 * Job notes are read by every helper of the job, so their length is limited. A note written whole (Write, or a
 * here-document as the reviewer does) is checked before it exists.
 */
const MAX_NOTE_WORDS = 600;
const NOTE = /\/jobs\/[^/\s"']+\/(?:spec|plan|review)[^/\s"']*\.md$/;
function checkNote(path, text) {
  const words = (text.match(/[^\s|]*\w[^\s|]*/g) ?? []).length;
  if (!NOTE.test(path) || words <= MAX_NOTE_WORDS) return;
  process.stderr.write(
    `Blocked: this note has ${words} words, the limit is ${MAX_NOTE_WORDS}, because every helper reads it. Keep what ` +
      "the next one must act on: criteria, decisions, open findings. Leave out what is fine, reasoning and output.\n",
  );
  process.exit(2);
}

const writesApi = (cmd) =>
  (cmd.match(COMMAND) ?? []).some((c) => /\bgh\s+api\b/.test(c) && API_FIELDS.test(c) && !API_GET.test(c));

const tool = input.tool_name;
if (tool === "Bash") {
  const cmd = expandVariables(String(input.tool_input?.command ?? ""));
  for (const [, before, , , after, body] of cmd.matchAll(
    /^(.*)<<-?\s*(["']?)(\w+)\2([^\n]*)\n([\s\S]*?)\n\s*\3(?=\n|$)/gm,
  ))
    checkNote(/>\s*["']?([^\s"'<>]+\.md)/.exec(before + after)?.[1] ?? "", body);
  if (!WRITES_TEXT.test(cmd) && !writesApi(cmd)) process.exit(0);
  if (inHome(cwd) || isFactoryRepo(projectRoot(existingDir(cwd)))) process.exit(0);
  // Message files count by their content; their paths (often in a factory home) do not.
  const files = [];
  const text = withoutFileCommands(cmd).replace(FILE_ARG, (written, lead, raw) => {
    const name = raw.replace(/^["']|["']$/g, "");
    // `gh api -F key=value` is a field; `-F key=@file` sends the file's text.
    if (/^\s*(?:-F|--field)[\s=]/.test(written) && /^[\w[\]]+=/.test(name) && /\bgh\s+api\b/.test(cmd)) {
      const file = /^[\w[\]]+=["']?@["']?([^"']+)/.exec(name)?.[1];
      if (!file) return written;
      if (file !== "-") files.push(file);
      return lead;
    }
    if (name !== "-") files.push(name);
    return lead;
  });
  let contents = "";
  for (const f of files) {
    const path = resolve(
      cwd,
      f
        .replace(/^~(?=\/)/, homedir())
        .replaceAll(/\$\{?FACTORY_HOME\}?/g, process.env.FACTORY_HOME ?? "$FACTORY_HOME"),
    );
    try {
      contents += `\n${readFileSync(path, "utf8")}`;
    } catch {
      // Written by a here-document in this same command: its text is part of the command and checked below.
      const name = f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const target = `>\\s*["']?${name}["']?`;
      const written = new RegExp(`\\bcat\\s*(?:${target}\\s*<<|<<-?\\s*["']?\\w+["']?\\s*${target}\\s*\\n)`);
      if (written.test(cmd)) continue;
      block(`cannot read the message file ${f} to check it (write it in a command of its own first)`);
    }
  }
  const all = `${text}\n${contents}`;
  const m = all.match(COMMAND_TERMS) ?? all.match(COMMAND_TERMS_CASED);
  if (m) block(`this command's text mentions "${m[0]}"`);
} else if (["Write", "Edit", "MultiEdit", "NotebookEdit"].includes(tool)) {
  const ti = input.tool_input ?? {};
  const file = String(ti.file_path ?? ti.notebook_path ?? "");
  if (!file) process.exit(0);
  const path = real(resolve(cwd, file));
  checkNote(path, String(ti.content ?? ""));
  if (inHome(path) || inClaude(path)) process.exit(0);
  const root = projectRoot(existingDir(dirname(path)));
  if (isFactoryRepo(root) || !isInside(root, path)) process.exit(0);
  const text = [ti.content, ti.new_string, ti.new_source, ...(ti.edits ?? []).map((e) => e?.new_string)]
    .filter((t) => typeof t === "string")
    .join("\n");
  // The owner may credit the factory in the project's own README: its name only, none of its files or roles.
  const isReadme = /^readme\.md$/i.test(relative(root, path));
  const m = (isReadme ? text.replace(/\bAI[ _]Factory\b/g, "") : text).match(CONTENT_TERMS);
  if (m) block(`the new text of ${file} names "${m[0]}"`);
}
process.exit(0);
