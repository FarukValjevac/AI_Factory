// The approval bridge: a PermissionRequest from a headless run, answered by the owner on Telegram.
import { askOwner, notifyOwner } from "./ask.js";
import { logDecision } from "./log.js";
import {
  eventFor,
  hookDecision,
  permissionCard,
  UNREACHABLE,
  type HookDecision,
  type PermissionRequest,
} from "./permission.js";
import { classify, loadDecisionPolicy } from "./policy.js";
import type { Telegram } from "../telegram/client.js";

const ALLOW: HookDecision = {
  hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
};

export async function answerPermission(
  root: string,
  req: PermissionRequest,
  tg: Telegram | undefined,
): Promise<HookDecision> {
  const event = eventFor(req);
  const c = classify(loadDecisionPolicy(root), event);
  if (c.class === "never") return ALLOW;
  if (!tg) return UNREACHABLE;
  if (c.class === "fyi") {
    await notifyOwner(tg, event, `${req.tool_name}: ${JSON.stringify(req.tool_input).slice(0, 300)}`);
    return ALLOW;
  }
  const card = permissionCard(req, event, c.why);
  const result = await askOwner(tg, card, { timeoutMinutes: c.timeoutMinutes });
  logDecision(root, card, result, "telegram");
  return hookDecision(result);
}
