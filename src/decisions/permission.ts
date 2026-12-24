// Permission requests from headless runs, turned into decision cards for the owner.
import type { Card, DecisionResult } from "./card.js";

export interface PermissionRequest {
  tool_name: string;
  tool_input: Record<string, unknown>;
}

const text = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v ?? ""));

/** Maps a tool call to an event in factory/decisions.yml. Unknown calls fall to the policy's default (ask). */
export function eventFor(req: PermissionRequest, tmpdir = process.env.TMPDIR): string {
  const cmd = text(req.tool_input.command);
  if (req.tool_name === "Bash") {
    const recursiveRm = /\brm\s+-[a-z]*[rR][a-z]*\b/i.test(cmd);
    if (/\b(git\s+clean|drop\s+(table|database)|truncate\s+table)\b/i.test(cmd)) return "delete_data";
    if (recursiveRm && !onlyTempTargets(cmd, tmpdir)) return "delete_data";
    if (/\bgit\s+push\b.*\b(main|master)\b|\bgh\s+pr\s+merge\b/.test(cmd)) return "merge_to_main";
    if (/\bgh\s+api\b[\s\S]*\/(auto_)?merge\b/.test(cmd) && /\s(-X|--method)[\s=]*["']?PUT\b/i.test(cmd))
      return "merge_to_main";
    if (/\b(npm|pnpm|yarn)\s+(install|i|add)\s+(?!-)[^\s]|\bpip\s+install\b|\bcargo\s+add\b/.test(cmd))
      return "new_dependency";
    if (/\b(deploy|kubectl|terraform\s+apply|fly\s+deploy|vercel)\b/.test(cmd)) return "deploy";
    if (recursiveRm) return "temp_cleanup";
  }
  return "tool_permission";
}

/**
 * True when every `rm` in the command removes only subfolders of the system temp directory: an agent clearing its
 * own scratch copy is not data loss. Paths with `..`, variables or the temp root itself do not count.
 */
export function onlyTempTargets(cmd: string, tmpdir?: string): boolean {
  const roots = ["/tmp/", "/private/tmp/", "/var/folders/"];
  if (tmpdir && tmpdir.startsWith("/")) roots.push(tmpdir.endsWith("/") ? tmpdir : `${tmpdir}/`);
  const calls = [...cmd.matchAll(/(?:^|[;&|(]\s*|\s)rm((?:\s+[^\s;&|)]+)+)/g)];
  if (!calls.length) return false;
  return calls.every((m) => {
    const targets = m[1]!
      .trim()
      .split(/\s+/)
      .filter((t) => !t.startsWith("-"));
    return (
      targets.length > 0 &&
      targets.every((t) => {
        const p = t.replace(/^["']|["']$/g, "");
        return (
          !p.includes("..") && !/[$`~]/.test(p) && roots.some((r) => p.startsWith(r) && p.length > r.length)
        );
      })
    );
  });
}

/** Events where the safer answer is no: the card recommends Deny. */
const RISKY = new Set(["delete_data", "merge_to_main", "deploy", "security_exception"]);

export function permissionCard(req: PermissionRequest, event: string, why?: string): Card {
  const what =
    req.tool_name === "Bash"
      ? text(req.tool_input.command)
      : `${req.tool_name} ${text(req.tool_input.file_path ?? req.tool_input.url ?? req.tool_input)}`;
  const short = what.length > 300 ? `${what.slice(0, 297)}...` : what;
  return {
    event,
    title: `Allow ${req.tool_name}? (${event.replace(/_/g, " ")})`.slice(0, 120),
    context: `${why ? `${why}. ` : ""}The headless run wants to run: ${short}`.slice(0, 400),
    options: [
      { label: "Allow", detail: "Run it and continue" },
      { label: "Deny", detail: "Skip it; the agent finds another way or stops" },
    ],
    recommended: RISKY.has(event) ? 1 : 0,
  };
}

export interface HookDecision {
  hookSpecificOutput: {
    hookEventName: "PermissionRequest";
    decision: { behavior: "allow" } | { behavior: "deny"; message: string; interrupt?: boolean };
  };
}

const out = (decision: HookDecision["hookSpecificOutput"]["decision"]): HookDecision => ({
  hookSpecificOutput: { hookEventName: "PermissionRequest", decision },
});

/** The owner's answer as the hook's reply. Silence and "later" stop the run (pause); they never allow. */
export function hookDecision(result: DecisionResult): HookDecision {
  switch (result.status) {
    case "answered":
      return result.option === "Allow"
        ? out({ behavior: "allow" })
        : out({
            behavior: "deny",
            message: "The owner denied this. Do not retry it; find another way or stop and report.",
          });
    case "discuss":
      return out({
        behavior: "deny",
        message: `The owner replied instead of approving: "${result.text}". Follow that.`,
      });
    case "later":
    case "paused":
      return out({
        behavior: "deny",
        interrupt: true,
        message:
          "Paused: the owner has not approved this yet. Stop here; the run resumes after the owner answers.",
      });
  }
}

/**
 * A harmless call that is only missing from the allowlist (event `tool_permission`): denied, and the run goes on.
 * Asking the owner about `git branch` would train them to approve without reading; risky events still ask.
 */
export const NOT_ALLOWLISTED: HookDecision = out({
  behavior: "deny",
  message:
    "Not on this job's allowlist, so it did not run. Use one simple command per call (no loops, pipes or $(...)), " +
    "e.g. npm run …, git status/diff/log/branch, gh pr view/list/checks, ls, cat, grep; or the Read/Grep/Glob tools.",
});

/** Without Telegram the owner cannot be asked, so the run pauses instead of guessing. */
export const UNREACHABLE: HookDecision = out({
  behavior: "deny",
  interrupt: true,
  message: "Paused: this needs the owner's approval and Telegram is not configured (docs/telegram.md).",
});
