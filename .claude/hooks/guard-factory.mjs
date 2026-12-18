#!/usr/bin/env node
// PreToolUse(Bash|Edit|Write|MultiEdit|NotebookEdit), headless runs only (FACTORY_HEADLESS=1): a job may not change
// the files that guard and budget it (hooks, settings, the CLI bundle, decision policy, budgets). Otherwise it could
// weaken its own gates for the rest of the run. The owner allows it for factory work with FACTORY_SELF_EDIT=1.
import { readFileSync } from "node:fs";

if (process.env.FACTORY_HEADLESS !== "1" || process.env.FACTORY_SELF_EDIT === "1") process.exit(0);
const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const PROTECTED =
  /(^|[\s/"'=])(\.claude\/hooks(\/|\b)|\.claude\/settings(\.local)?\.json|plugin\/hooks\.json|factory\/bin\/|factory\/decisions\.yml|factory\/activation\.yml|pinned-guards(\/|\b))/;

function block(what) {
  process.stderr.write(
    `Blocked: ${what} guards or budgets this run, so a headless job may not change it. ` +
      "If the issue needs it, stop and report; the owner can rerun with FACTORY_SELF_EDIT=1.\n",
  );
  process.exit(2);
}

const tool = input.tool_name;
if (tool === "Bash") {
  const cmd = String(input.tool_input?.command ?? "");
  // Reading these files is fine; anything that can write, move or delete them is not.
  const writes =
    /(>|\btee\b|\bsed\s+-[a-z]*i|\bperl\s+-[a-z]*i|\brm\b|\bmv\b|\bcp\b|\bln\b|\bchmod\b|\btruncate\b|\binstall\b|\bgit\s+(checkout|restore|apply|am|mv|rm)\b|\bnode\s+-e\b|\bpython3?\b|\bnpm\s+run\s+build:bin\b)/;
  if (PROTECTED.test(cmd) && writes.test(cmd)) block(cmd.match(PROTECTED)[2]);
  // The bundle is rebuilt from source: that is a change to the CLI the hooks run.
  if (/\bnpm\s+run\s+(-s\s+)?build:bin\b/.test(cmd)) block("factory/bin/factory.mjs");
} else {
  const file = String(input.tool_input?.file_path ?? input.tool_input?.notebook_path ?? "");
  const m = `/${file}`.match(PROTECTED);
  if (m) block(m[2]);
}
process.exit(0);
