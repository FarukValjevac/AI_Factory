import { describe, expect, it } from "vitest";
import { CardSchema } from "./card.js";
import { eventFor, hookDecision, permissionCard, UNREACHABLE } from "./permission.js";

const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command } });

describe("eventFor", () => {
  it.each([
    ["rm -rf dist", "delete_data"],
    ["rm -fr dist", "delete_data"],
    ["rm -r dist", "delete_data"],
    ["rm notes.txt", "tool_permission"],
    ["git clean -fdx", "delete_data"],
    ["rm -rf /tmp/rv5 && git worktree add --detach /tmp/rv5 origin/x", "temp_cleanup"],
    ["rm -rf /private/tmp/a /tmp/b", "temp_cleanup"],
    ["rm -rf /tmp/a dist", "delete_data"],
    ["rm -rf /tmp/../Users/me", "delete_data"],
    ["rm -rf /tmp", "delete_data"],
    ["rm -rf /tmp/$X", "delete_data"],
    ["rm -rf /tmp/a; rm -rf src", "delete_data"],
    ["rm -rf /tmp/a && git push origin main", "merge_to_main"],
    ["git push origin main", "merge_to_main"],
    ["gh pr merge 12 --squash", "merge_to_main"],
    ["gh api -X PUT repos/o/r/pulls/12/merge", "merge_to_main"],
    ["gh api \\\n --method PUT \\\n repos/o/r/pulls/$(cat n)/merge", "merge_to_main"],
    ["gh api repos/o/r/pulls/12/merge", "tool_permission"],
    ["npm install left-pad", "new_dependency"],
    ["pip install requests", "new_dependency"],
    ["terraform apply", "deploy"],
    ["npm install", "tool_permission"],
    ["curl https://example.com", "tool_permission"],
  ])("%s → %s", (cmd, event) => {
    expect(eventFor(bash(cmd))).toBe(event);
  });

  it("treats non-shell tools as a plain permission request", () => {
    expect(eventFor({ tool_name: "WebFetch", tool_input: { url: "https://example.com" } })).toBe(
      "tool_permission",
    );
  });
});

describe("permissionCard", () => {
  it("is a valid card that recommends Deny for risky events and Allow otherwise", () => {
    const risky = CardSchema.parse(permissionCard(bash("rm -rf data"), "delete_data", "Irreversible"));
    expect(risky.recommended).toBe(1);
    expect(risky.context).toContain("rm -rf data");
    expect(CardSchema.parse(permissionCard(bash("curl x"), "tool_permission")).recommended).toBe(0);
  });

  it("stays within Telegram card limits for long commands", () => {
    expect(() => CardSchema.parse(permissionCard(bash("x".repeat(5000)), "tool_permission"))).not.toThrow();
  });
});

describe("hookDecision", () => {
  const at = "t";
  it("allows only on an explicit Allow", () => {
    expect(
      hookDecision({ status: "answered", option: "Allow", index: 0, by: 1, at }).hookSpecificOutput.decision,
    ).toEqual({
      behavior: "allow",
    });
    expect(
      hookDecision({ status: "answered", option: "Deny", index: 1, by: 1, at }).hookSpecificOutput.decision
        .behavior,
    ).toBe("deny");
  });

  it("passes the owner's reply to the agent", () => {
    const d = hookDecision({ status: "discuss", text: "use the staging db", by: 1, at }).hookSpecificOutput
      .decision;
    expect(d).toMatchObject({ behavior: "deny" });
    expect(JSON.stringify(d)).toContain("use the staging db");
  });

  it("pauses the run on silence or later, never allows", () => {
    for (const r of [
      { status: "paused", reason: "timeout", at } as const,
      { status: "later", by: 1, at } as const,
    ]) {
      expect(hookDecision(r).hookSpecificOutput.decision).toMatchObject({
        behavior: "deny",
        interrupt: true,
      });
    }
    expect(UNREACHABLE.hookSpecificOutput.decision).toMatchObject({ behavior: "deny", interrupt: true });
  });
});
