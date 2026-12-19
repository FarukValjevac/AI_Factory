#!/usr/bin/env node
// PermissionRequest: in headless factory runs (FACTORY_HEADLESS=1) the owner answers on Telegram.
// Interactive sessions are untouched: no output means Claude Code shows its normal permission dialog.
// Runs the factory CLI the job pinned (FACTORY_CLI), else the one of the factory checkout these hooks belong to.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { factoryHome, projectRoot } from "./lib/home.mjs";

if (process.env.FACTORY_HEADLESS !== "1") process.exit(0);
const root = projectRoot(process.env.CLAUDE_PROJECT_DIR || process.cwd());
const cli = [
  // A headless job pins the CLI it started with (src/jobs/pin.ts), so a branch switch cannot change it.
  process.env.FACTORY_CLI || "",
  join(dirname(fileURLToPath(import.meta.url)), "..", "..", "factory", "bin", "factory.mjs"),
  join(process.env.CLAUDE_PLUGIN_ROOT || "", "factory", "bin", "factory.mjs"),
].find((p) => existsSync(p));

function pause(reason) {
  // Tell the job runner this was a pause, not a crash (Claude Code does not show the message in the output).
  try {
    const state = join(factoryHome(root), "state");
    mkdirSync(state, { recursive: true });
    writeFileSync(join(state, "paused.json"), JSON.stringify({ reason }) + "\n");
  } catch {
    // best effort
  }
  // Fail closed: if the bridge cannot run, pause the run rather than let the call through.
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: {
          behavior: "deny",
          interrupt: true,
          message: `Paused: the approval bridge failed (${reason})`,
        },
      },
    }),
  );
  process.exit(0);
}

if (!cli) pause("factory CLI not found");
const r = spawnSync("node", [cli, "permission"], {
  cwd: root,
  input: readFileSync(0, "utf8"),
  encoding: "utf8",
  env: { ...process.env, CLAUDE_PROJECT_DIR: root },
});
if (r.status !== 0) pause((r.stderr || "").trim().slice(0, 200));
process.stdout.write(r.stdout);
