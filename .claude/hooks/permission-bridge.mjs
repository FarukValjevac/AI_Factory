#!/usr/bin/env node
// PermissionRequest: in headless factory runs (FACTORY_HEADLESS=1) the owner answers on Telegram.
// Interactive sessions are untouched: no output means Claude Code shows its normal permission dialog.
// Runs the factory CLI from the project (factory/bin, after `factory init`) or from the installed plugin.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

if (process.env.FACTORY_HEADLESS !== "1") process.exit(0);
const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const cli = [
  join(root, "factory", "bin", "factory.mjs"),
  join(process.env.CLAUDE_PLUGIN_ROOT || "", "factory", "bin", "factory.mjs"),
].find((p) => existsSync(p));

function pause(reason) {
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

if (!cli) pause("factory CLI not found; run /factory:init");
const r = spawnSync("node", [cli, "permission"], {
  cwd: root,
  input: readFileSync(0, "utf8"),
  encoding: "utf8",
  env: { ...process.env, CLAUDE_PROJECT_DIR: root },
});
if (r.status !== 0) pause((r.stderr || "").trim().slice(0, 200));
process.stdout.write(r.stdout);
