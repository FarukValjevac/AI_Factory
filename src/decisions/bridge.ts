// The approval bridge: a PermissionRequest from a headless run, answered by the owner on Telegram.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { askOwner, notifyOwner } from "./ask.js";
import { SwitchedOffError } from "../telegram/switch.js";
import { logDecision } from "./log.js";
import {
  eventFor,
  hookDecision,
  NOT_ALLOWLISTED,
  permissionCard,
  UNREACHABLE,
  type HookDecision,
  type PermissionRequest,
} from "./permission.js";
import { classify, loadHomePolicy } from "./policy.js";
import type { Telegram } from "../telegram/client.js";

const ALLOW: HookDecision = {
  hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
};

/** Leaves a marker for the job runner whenever the reply stops the run. */
function recordPause(home: string, req: PermissionRequest, d: HookDecision): HookDecision {
  const decision = d.hookSpecificOutput.decision;
  if (decision.behavior === "deny" && decision.interrupt) {
    mkdirSync(join(home, "state"), { recursive: true });
    writeFileSync(
      join(home, "state", "paused.json"),
      `${JSON.stringify({ tool: req.tool_name, reason: decision.message })}\n`,
    );
  }
  return d;
}

export async function answerPermission(
  home: string,
  req: PermissionRequest,
  tg: Telegram | undefined,
): Promise<HookDecision> {
  const decision = await decidePermission(home, req, tg).catch((e: unknown) => {
    if (e instanceof SwitchedOffError) return UNREACHABLE; // while the card waited
    throw e;
  });
  return recordPause(home, req, decision);
}

async function decidePermission(
  home: string,
  req: PermissionRequest,
  tg: Telegram | undefined,
): Promise<HookDecision> {
  const event = eventFor(req);
  if (event === "tool_permission") return NOT_ALLOWLISTED;
  const c = classify(loadHomePolicy(home), event);
  if (c.class === "never") return ALLOW;
  if (!tg) return UNREACHABLE;
  if (c.class === "fyi") {
    await notifyOwner(tg, event, `${req.tool_name}: ${JSON.stringify(req.tool_input).slice(0, 300)}`);
    return ALLOW;
  }
  const card = permissionCard(req, event, c.why);
  const result = await askOwner(tg, card, { timeoutMinutes: c.timeoutMinutes });
  logDecision(home, card, result, "telegram");
  return hookDecision(result);
}
