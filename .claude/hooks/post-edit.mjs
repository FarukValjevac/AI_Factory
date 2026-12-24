#!/usr/bin/env node
// PostToolUse(Edit|Write): format the edited file, then typecheck TypeScript.
// Exit code 2 sends stderr back to the agent so it fixes type errors right away.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { guardsApply } from "./lib/home.mjs";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
if (!guardsApply(input)) process.exit(0); // a project that does not use the factory
const file = String(input?.tool_input?.file_path ?? "");
const root = process.env.CLAUDE_PROJECT_DIR || input?.cwd || process.cwd();
if (!file) process.exit(0);

const formattable = [".ts", ".tsx", ".js", ".mjs", ".json", ".md", ".yml", ".yaml", ".css", ".html"];
if (formattable.includes(extname(file))) {
  spawnSync("npx", ["--no-install", "prettier", "--write", "--ignore-unknown", file], { cwd: root });
}

if ([".ts", ".tsx"].includes(extname(file)) && process.env.FACTORY_SKIP_TYPECHECK !== "1") {
  const tsc = spawnSync("npx", ["--no-install", "tsc", "--noEmit", "--pretty", "false"], {
    cwd: root,
    encoding: "utf8",
  });
  if (tsc.status !== 0) {
    const out = `${tsc.stdout}${tsc.stderr}`.split("\n").slice(0, 30).join("\n");
    process.stderr.write(`Typecheck failed after editing ${file}:\n${out}\n`);
    process.exit(2);
  }
}
process.exit(0);
