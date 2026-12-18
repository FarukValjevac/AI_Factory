#!/usr/bin/env node
// Caps parallel implementers (factory/activation.yml → caps.max_parallel_implementers) and makes
// parallel ones work in their own git worktree.
//   PreToolUse(Agent)  reserve a slot for an implementer, or block (exit 2) when the cap is reached
//   PostToolUse(Agent) tie the slot to the launched agent's id (subagents run in the background)
//   SubagentStop       free the agent's slot
// Slots older than 3 hours are treated as stale and freed.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const dir = join(root, ".factory", "state", "implementers");
const event = input.hook_event_name;

/** The cap pinned at job start (src/jobs/pin.ts), else the project's (factory/activation.yml), else the installed plugin's, else 4. */
function cap() {
  for (const base of [process.env.FACTORY_POLICY_ROOT, root, process.env.CLAUDE_PLUGIN_ROOT]) {
    if (!base) continue;
    try {
      const m = readFileSync(join(base, "factory", "activation.yml"), "utf8").match(
        /max_parallel_implementers:\s*(\d+)/,
      );
      if (m) return Number(m[1]);
    } catch {
      // not there: try the next place
    }
  }
  return 4;
}

function active() {
  if (!existsSync(dir)) return [];
  const now = Date.now();
  return readdirSync(dir).filter((f) => {
    if (now - statSync(join(dir, f)).mtimeMs > 3 * 3600_000) {
      rmSync(join(dir, f), { force: true });
      return false;
    }
    return true;
  });
}

if (event === "SubagentStop") {
  if (input.agent_id) rmSync(join(dir, String(input.agent_id)), { force: true });
  process.exit(0);
}

// Installed as a plugin, the role is namespaced: factory:implementer.
const type = String(input.tool_input?.subagent_type ?? "");
if (input.tool_name !== "Agent" || !/^(factory:)?implementer$/.test(type)) process.exit(0);
const pending = join(dir, `pending-${input.tool_use_id}`);

if (event === "PreToolUse") {
  const running = active().length;
  const limit = cap();
  if (running >= limit) {
    process.stderr.write(
      `Blocked: ${running} implementers are already running (cap ${limit}, factory/activation.yml). ` +
        "Wait for one to finish, then start the next task.\n",
    );
    process.exit(2);
  }
  if (running >= 1 && input.tool_input?.isolation !== "worktree") {
    process.stderr.write(
      'Blocked: another implementer is running. Start parallel implementers with isolation: "worktree" ' +
        "so they do not edit the same checkout.\n",
    );
    process.exit(2);
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(pending, String(Date.now()));
  process.exit(0);
}

if (event === "PostToolUse" && existsSync(pending)) {
  const agentId = input.tool_response?.agentId;
  if (input.tool_response?.isAsync && agentId) renameSync(pending, join(dir, String(agentId)));
  else rmSync(pending, { force: true }); // ran in the foreground: already finished
}
process.exit(0);
