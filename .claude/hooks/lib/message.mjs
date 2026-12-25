// The texts a git or gh command publishes, for the guards that read them: its files, and whether `gh api` writes.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

/** One simple command: everything up to a separator outside quotes. */
export const COMMAND = /(?:'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]|[^'"\\\n;&|])+/g;
/** `gh api` writes when it sends fields or a body, unless the call says GET; in a cloud session it is the only way. */
const API_FIELDS =
  /\s(?:-[fF]["'\s=\w]|(?:--field|--raw-field|--input)[\s=])|\s(?:-X|--method)[\s=]*["']?(?:POST|PATCH|PUT)\b/i;
const API_GET = /\s(?:-X|--method)[\s=]*["']?GET\b/i;
const FILE_ARG =
  /(^|\s)(?:-F|--file|--body-file|--notes-file|--field|--input)(?:\s+|=)("[^"]*"|'[^']*'|[^\s;&|)]+)/g;

export const writesApi = (cmd) =>
  (cmd.match(COMMAND) ?? []).some((c) => /\bgh\s+api\b/.test(c) && API_FIELDS.test(c) && !API_GET.test(c));

/**
 * Whether a here-document of the command can end: a line starts with its name. Without this look first, a pattern that
 * searches the end of each one reads a long command again and again.
 */
export function endsDocument(cmd) {
  const starts = new Set([...cmd.matchAll(/^[^\S\n]*(\w+)/gm)].map((m) => m[1]));
  const names = new Set([...cmd.matchAll(/<<-?\s*["']?\\?(\w+)/g)].map((m) => m[1]));
  // A pattern may also take the start of the name for the name.
  return [...names].some((name) => [...name].some((_, i) => starts.has(name.slice(0, i + 1))));
}

/** The message files a command names, and the command without those arguments. */
export function messageFiles(cmd) {
  const files = [];
  const rest = cmd.replace(FILE_ARG, (written, lead, raw) => {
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
  return { rest, files };
}

/**
 * What a message file holds; empty when a here-document in the same command writes it (its text is part of the
 * command), undefined when it cannot be read.
 */
export function readMessageFile(file, cwd, cmd) {
  const path = resolve(
    cwd,
    file
      .replace(/^~(?=\/)/, homedir())
      .replaceAll(/\$\{?FACTORY_HOME\}?/g, process.env.FACTORY_HOME ?? "$FACTORY_HOME"),
  );
  try {
    return readFileSync(path, "utf8");
  } catch {
    const name = file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const target = `>\\s*["']?${name}["']?`;
    const written = new RegExp(`\\bcat\\s*(?:${target}\\s*<<|<<-?\\s*["']?\\w+["']?\\s*${target}\\s*\\n)`);
    return written.test(cmd) ? "" : undefined;
  }
}

export const unreadable = (file) =>
  `cannot read the message file ${file} to check it (write it in a command of its own first)`;
