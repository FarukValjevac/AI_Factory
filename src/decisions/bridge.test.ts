import { cpSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  it("pauses on a risky command instead of guessing, and leaves a marker for the job runner", async () => {
    const root = mkdtempSync(join(tmpdir(), "bridge-"));
    cpSync("factory", join(root, "factory"), { recursive: true });
    expect(await answerPermission(root, bash("rm -rf src"), undefined)).toEqual(UNREACHABLE);
    expect(JSON.parse(readFileSync(join(root, ".factory", "state", "paused.json"), "utf8")).tool).toBe(
      "Bash",
    );
    expect(await answerPermission(root, bash("gh pr merge 3"), undefined)).toEqual(UNREACHABLE);
  });

  it("leaves no marker when the run goes on", async () => {
    const root = mkdtempSync(join(tmpdir(), "bridge-"));
    cpSync("factory", join(root, "factory"), { recursive: true });
    await answerPermission(root, bash("for s in a; do echo $s; done"), undefined);
    expect(existsSync(join(root, ".factory", "state", "paused.json"))).toBe(false);
  });
});
