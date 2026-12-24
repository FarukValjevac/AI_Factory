#!/usr/bin/env node
// PreToolUse(Read|Edit|Write|Bash): block access to .env files and private keys. `.env.example` is allowed.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { guardsApply } from "./lib/home.mjs";
import { noteTrouble } from "./lib/note.mjs";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
if (!guardsApply(input)) process.exit(0); // a project that does not use the factory
noteTrouble("guard-secrets", input);
const isSecret = (name) =>
  (/^\.env(\..+)?$/.test(name) && name !== ".env.example") ||
  /.+\.(pem|key|p12|pfx)$/.test(name) ||
  /^id_(rsa|ed25519|ecdsa)$/.test(name);

/**
 * Drops text that is only written, never read or run: messages, titles and bodies of git commit and gh, and
 * here-documents that cat writes to a file. Text the shell expands ($(...), backticks) stays, and here-documents stay
 * when the command also runs something that could execute them.
 */
function withoutTexts(cmd) {
  const isPlain = (text) => !/\$\(|`/.test(text);
  let doc = "";
  const rest = cmd.replace(
    /^([^\n|]*\bcat\b[^\n|]*<<-?\s*(["']?)(\w+)\2[^\n|]*)\n([\s\S]*?)\n\s*\3(?=\n|$)/gm,
    (all, line, quote, _name, body) => {
      if (!line.includes(">") || (!quote && !isPlain(body))) return all;
      doc += body;
      return line;
    },
  );
  const runs =
    /(^|[\s;&|(/])((ba|z|da)?sh|source|eval|exec|node|python[\d.]*|npx|tsx|ruby|perl|chmod|xargs)\b|(^|[\s;&|(])\.{1,2}[\s/]/;
  const kept = doc && runs.test(rest) ? cmd : rest;
  return kept.replace(
    /\b(?:git\s+(?:-C\s+\S+\s+)?commit|gh\s+(?:pr|issue|release)\s+[a-z]+)\b(?:'[^']*'|"(?:\\[\s\S]|[^"\\])*"|[^'"\n;&|])*/g,
    (part) =>
      part.replace(
        /(\s(?:-m|-b|-t|-n|--message|--body|--title|--notes|--subject)(?:\s+|=))('[^']*'|"(?:\\[\s\S]|[^"\\])*")/g,
        (all, flag, text) => (text.startsWith("'") || isPlain(text) ? flag : all),
      ),
  );
}

// A file path, or each word of a shell command (quotes and redirections split off).
// shortcut: a name built at run time (cat .e"nv", $VAR) is not seen; the job container is the real boundary.
const typed = input?.tool_input?.command;
const command = typed && withoutTexts(String(typed));
const words = command
  ? String(command).split(/[\s'"`<>|;&()=]+/)
  : [String(input?.tool_input?.file_path ?? "")];
const hit = words.map((w) => basename(w)).find(isSecret);
if (hit) {
  process.stderr.write(`Blocked: ${hit} may contain secrets. Use .env.example for documentation.\n`);
  process.exit(2);
}
process.exit(0);
