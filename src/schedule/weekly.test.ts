import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { claimWeeklyRun, setWeeklyCheckout, weeklyCli, weeklyCommand, weeklyState } from "./weekly.js";

const at = (day: string) => new Date(`${day}T10:00:00Z`);

/** A checkout whose CLI writes its arguments to `calls` and ends with the code `exit` gives for the command. */
function checkout(exit: Record<string, number> = {}): { dir: string; calls: string } {
  const dir = mkdtempSync(join(tmpdir(), "it's a checkout-"));
  const calls = join(dir, "calls");
  mkdirSync(join(dir, "factory", "bin"), { recursive: true });
  writeFileSync(
    weeklyCli(dir),
    `import { appendFileSync } from "node:fs";
     const a = process.argv.slice(4);
     appendFileSync(${JSON.stringify(calls)}, a.join(" ") + "\\n");
     process.exit(${JSON.stringify(exit)}[a[0]] ?? 0);`,
  );
  return { dir, calls };
}

describe("the weekly run", () => {
  const state = () => mkdtempSync(join(tmpdir(), "weekly-"));

  it("is off until a checkout is set", () => {
    expect(claimWeeklyRun(state(), at("2026-12-28"))).toBeUndefined();
    expect(claimWeeklyRun("/nowhere/weekly", at("2026-12-28"))).toBeUndefined();
  });

  it("starts once when the last one is a week old, however late the machine is back", () => {
    const d = state();
    const { dir } = checkout();
    setWeeklyCheckout(d, dir);
    expect(claimWeeklyRun(d, at("2026-12-21"))).toEqual({ checkout: dir, days: 7 });
    expect(claimWeeklyRun(d, at("2026-12-21"))).toBeUndefined();
    expect(claimWeeklyRun(d, at("2026-12-27"))).toBeUndefined();
    expect(claimWeeklyRun(d, at("2027-01-06"))).toEqual({ checkout: dir, days: 16 });
    expect(claimWeeklyRun(d, at("2027-06-01"))).toEqual({ checkout: dir, days: 28 });
  });

  it("does not use up the week when the checkout is gone, and says so", () => {
    const d = state();
    setWeeklyCheckout(d, "/nowhere/factory");
    expect(claimWeeklyRun(d, at("2026-12-28"))).toBeUndefined();
    expect(weeklyState(d, at("2026-12-28"))).toEqual({ checkout: "/nowhere/factory", missing: true });
  });

  it("runs the Coach, then the Gardener, and reports only the one that broke off silently", () => {
    const { dir, calls } = checkout({ coach: 1, garden: 3 });
    spawnSync("/bin/sh", ["-c", weeklyCommand(process.execPath, dir, 9, "/log")]);
    expect(readFileSync(calls, "utf8").trim().split("\n")).toEqual([
      "coach --days 9",
      "notify job_stopped The weekly coach run broke off (exit 1). Log: /log",
      "garden",
    ]);
  });
});
