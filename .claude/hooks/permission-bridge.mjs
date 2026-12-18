#!/usr/bin/env node
// PermissionRequest: in headless factory runs (FACTORY_HEADLESS=1) the owner answers on Telegram.
// Interactive sessions are untouched: no output means Claude Code shows its normal permission dialog.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

if (process.env.FACTORY_HEADLESS !== "1") process.exit(0);
const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const r = spawnSync("npx", ["--no-install", "tsx", join(root, "scripts", "permission-bridge.ts")], {
  cwd: root,
  input: readFileSync(0, "utf8"),
  encoding: "utf8",
});
if (r.status !== 0) {
  // Fail closed: if the bridge breaks, pause the run rather than let the call through.
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: {
          behavior: "deny",
          interrupt: true,
          message: `Paused: the approval bridge failed (${(r.stderr || "").trim().slice(0, 200)})`,
        },
      },
    }),
  );
  process.exit(0);
}
process.stdout.write(r.stdout);
