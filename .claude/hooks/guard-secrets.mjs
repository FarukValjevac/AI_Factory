#!/usr/bin/env node
// PreToolUse(Read|Edit|Write): block access to .env files and private keys. `.env.example` is allowed.
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const file = String(input?.tool_input?.file_path ?? "");
const name = basename(file);
const isEnv = /^\.env(\..+)?$/.test(name) && name !== ".env.example";
const isKey = /\.(pem|key|p12|pfx)$/.test(name) || /^id_(rsa|ed25519|ecdsa)$/.test(name);
if (isEnv || isKey) {
  process.stderr.write(`Blocked: ${name} may contain secrets. Use .env.example for documentation.\n`);
  process.exit(2);
}
process.exit(0);
