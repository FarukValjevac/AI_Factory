// PermissionRequest hook handler for headless runs (called by .claude/hooks/permission-bridge.mjs).
// Reads the request on stdin, asks the owner on Telegram when the decision policy says so, and prints
// the hook's decision. No Telegram, silence or "later" pause the run; nothing is ever approved by default.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { askOwner, notifyOwner } from "../src/decisions/ask.js";
import { logDecision } from "../src/decisions/log.js";
import {
  eventFor,
  hookDecision,
  permissionCard,
  UNREACHABLE,
  type PermissionRequest,
} from "../src/decisions/permission.js";
import { classify, loadDecisionPolicy } from "../src/decisions/policy.js";
import { telegram, telegramConfigFromEnv } from "../src/telegram/client.js";

const envFile = join(homedir(), ".config", "ai-factory", ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const req = JSON.parse(readFileSync(0, "utf8")) as PermissionRequest;
const event = eventFor(req);
const c = classify(loadDecisionPolicy(root), event);
const cfg = telegramConfigFromEnv();
const reply = (o: unknown) => process.stdout.write(JSON.stringify(o));

if (c.class === "never") {
  reply({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });
} else if (!cfg) {
  reply(UNREACHABLE);
} else {
  const tg = telegram(cfg);
  if (c.class === "fyi") {
    await notifyOwner(tg, event, `${req.tool_name}: ${JSON.stringify(req.tool_input).slice(0, 300)}`);
    reply({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });
  } else {
    const card = permissionCard(req, event, c.why);
    const result = await askOwner(tg, card, { timeoutMinutes: c.timeoutMinutes });
    logDecision(root, card, result, "telegram");
    reply(hookDecision(result));
  }
}
