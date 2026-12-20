import { describe, expect, it } from "vitest";
import { keepAwakeArgs } from "./keep-awake.js";

describe("keepAwakeArgs", () => {
  it("keeps a Mac awake for long commands until the process ends", () => {
    expect(keepAwakeArgs("run-issue", 42, "darwin", {})).toEqual(["-i", "-s", "-w", "42"]);
    expect(keepAwakeArgs("trial", 7, "darwin", {})).toEqual(["-i", "-s", "-w", "7"]);
  });
  it("does nothing for short commands, other systems or when sleep is allowed", () => {
    expect(keepAwakeArgs("notify", 42, "darwin", {})).toBeUndefined();
    expect(keepAwakeArgs(undefined, 42, "darwin", {})).toBeUndefined();
    expect(keepAwakeArgs("run-issue", 42, "linux", {})).toBeUndefined();
    expect(keepAwakeArgs("run-issue", 42, "darwin", { FACTORY_ALLOW_SLEEP: "1" })).toBeUndefined();
  });
});
