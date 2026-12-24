#!/usr/bin/env node
// PostToolUse(Edit|Write): format the edited file, then typecheck TypeScript.
// Exit code 2 sends stderr back to the agent so it fixes type errors right away.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { guardsApply } from "./lib/home.mjs";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
if (!guardsApply(input)) process.exit(0); // a project that does not use the factory
const file = String(input?.tool_input?.file_path ?? "");
const root = process.env.CLAUDE_PROJECT_DIR || input?.cwd || process.cwd();
if (!file) process.exit(0);

/** The session's folder when it holds `name`, else the nearest folder above the file that does (a cloud session can
 * start in the repository's parent folder). */
function projectWith(name) {
  if (existsSync(join(root, name))) return root;
  for (let dir = dirname(resolve(root, file)); ; dir = dirname(dir)) {
    if (existsSync(join(dir, name))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

const formattable = [".ts", ".tsx", ".js", ".mjs", ".json", ".md", ".yml", ".yaml", ".css", ".html"];
if (formattable.includes(extname(file))) {
  spawnSync("npx", ["--no-install", "prettier", "--write", "--ignore-unknown", resolve(root, file)], {
    cwd: projectWith(".prettierignore") ?? projectWith("package.json") ?? root,
  });
}

const typed = projectWith("tsconfig.json");
if (typed && [".ts", ".tsx"].includes(extname(file)) && process.env.FACTORY_SKIP_TYPECHECK !== "1") {
  const tsc = spawnSync("npx", ["--no-install", "tsc", "--noEmit", "--pretty", "false"], {
    cwd: typed,
    encoding: "utf8",
  });
  if (tsc.status !== 0) {
    const out = `${tsc.stdout}${tsc.stderr}`.split("\n").slice(0, 30).join("\n");
    process.stderr.write(`Typecheck failed after editing ${file}:\n${out}\n`);
    process.exit(2);
  }
}
process.exit(0);
