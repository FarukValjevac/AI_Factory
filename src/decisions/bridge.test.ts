import { describe, expect, it } from "vitest";
import { answerPermission } from "./bridge.js";
import { NOT_ALLOWLISTED, UNREACHABLE } from "./permission.js";

const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command } });

describe("answerPermission without Telegram", () => {
  it("denies a harmless command outside the allowlist and lets the run go on", async () => {
    const d = await answerPermission(process.cwd(), bash('for s in a b; do echo "$s"; done'), undefined);
    expect(d).toEqual(NOT_ALLOWLISTED);
    expect(d.hookSpecificOutput.decision).not.toHaveProperty("interrupt");
  });

  it("pauses on a risky command instead of guessing", async () => {
    expect(await answerPermission(process.cwd(), bash("rm -rf src"), undefined)).toEqual(UNREACHABLE);
    expect(await answerPermission(process.cwd(), bash("gh pr merge 3"), undefined)).toEqual(UNREACHABLE);
  });
});
