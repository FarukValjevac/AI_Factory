#!/usr/bin/env node
// SessionStart and Stop: when the factory's data lives in its own git repository (`factory data init`, for cloud
// sessions, whose machines are temporary), take what others pushed at the start and push what changed after each
// turn. Does nothing on a machine without such a repository. Never blocks: a failure is shown as a message.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { homesBase } from "./lib/home.mjs";

// A headless job is synced by run-issue when it ends.
if (process.env.FACTORY_HEADLESS || !existsSync(join(dirname(homesBase()), ".ai-factory-data")))
  process.exit(0);

let event = "";
try {
  event = JSON.parse(readFileSync(0, "utf8") || "{}").hook_event_name ?? "";
} catch {
  // No input: a full sync.
}
const cli = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "factory", "bin", "factory.mjs");
const args = [cli, "data", "sync", ...(event === "Stop" ? ["--if-changed"] : [])];
const r = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 90_000 });
let result;
try {
  result = JSON.parse(r.stdout.trim().split("\n").at(-1));
} catch {
  result = { status: "failed", detail: (r.stderr || "no answer").trim().slice(-300) };
}
if (result.status === "failed")
  console.log(JSON.stringify({ systemMessage: `Factory data not saved to GitHub: ${result.detail}` }));
