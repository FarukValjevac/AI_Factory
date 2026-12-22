#!/usr/bin/env node
// PreToolUse(Read|Edit|Write|Bash): block access to .env files and private keys. `.env.example` is allowed.
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const isSecret = (name) =>
  (/^\.env(\..+)?$/.test(name) && name !== ".env.example") ||
  /.+\.(pem|key|p12|pfx)$/.test(name) ||
  /^id_(rsa|ed25519|ecdsa)$/.test(name);

// A file path, or each word of a shell command (quotes and redirections split off).
// shortcut: a name built at run time (cat .e"nv", $VAR) is not seen; the job container is the real boundary.
const command = input?.tool_input?.command;
const words = command
  ? String(command).split(/[\s'"`<>|;&()=]+/)
  : [String(input?.tool_input?.file_path ?? "")];
const hit = words.map((w) => basename(w)).find(isSecret);
if (hit) {
  process.stderr.write(`Blocked: ${hit} may contain secrets. Use .env.example for documentation.\n`);
  process.exit(2);
}
process.exit(0);
