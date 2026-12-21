import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  weeklyCommand,
  weeklyCron,
  weeklyPlist,
  WEEKLY_LABEL,
  type WeeklySchedule,
  protectedFolderWarning,
} from "./weekly.js";

const s: WeeklySchedule = {
  node: "/opt/node/bin/node",
  cli: "/work/AI Factory/factory/bin/factory.mjs",
  project: "/work/AI Factory",
  path: "/opt/node/bin:/usr/bin:/bin",
  logDir: "/home/me/.local/state/ai-factory/weekly",
};

describe("weekly schedule", () => {
  it("runs the Coach, then the Gardener, on the factory checkout", () => {
    const c = weeklyCommand(s);
    expect(c.indexOf(" coach")).toBeLessThan(c.indexOf(" garden"));
    expect(c).toContain("'/work/AI Factory/factory/bin/factory.mjs' --project '/work/AI Factory' coach");
  });

  it("writes a launchd job for Monday 07:00 with a log and the PATH", () => {
    const p = weeklyPlist(s);
    expect(p).toContain(`<string>${WEEKLY_LABEL}</string>`);
    expect(p).toMatch(/<key>Weekday<\/key><integer>1<\/integer>/);
    expect(p).toMatch(/<key>Hour<\/key><integer>7<\/integer>/);
    expect(p).toContain("<string>/opt/node/bin:/usr/bin:/bin</string>");
    expect(p).toContain("/home/me/.local/state/ai-factory/weekly/weekly.log");
    expect(weeklyPlist({ ...s, project: "/a&b<c>" })).toContain("/a&amp;b&lt;c&gt;");
  });

  it("is a valid property list", () => {
    try {
      execFileSync("which", ["plutil"]);
    } catch {
      return; // no plutil (not macOS): nothing to lint with
    }
    const f = join(mkdtempSync(join(tmpdir(), "plist-")), "w.plist");
    writeFileSync(f, weeklyPlist(s));
    expect(execFileSync("plutil", ["-lint", f], { encoding: "utf8" })).toMatch(/OK/);
  });

  it("offers a crontab line elsewhere", () => {
    expect(weeklyCron(s)).toMatch(/^0 7 \* \* 1 cd '\/work\/AI Factory' && PATH=/);
  });
});

describe("protectedFolderWarning", () => {
  const node = "/opt/homebrew/bin/node";
  it("warns for a project in Documents on macOS and names node", () => {
    const w = protectedFolderWarning("/Users/a/Documents/Work/f", "/Users/a", node, "darwin");
    expect(w).toContain("~/Documents");
    expect(w).toContain(node);
  });
  it("stays quiet outside protected folders, for look-alike names, and on Linux", () => {
    expect(protectedFolderWarning("/Users/a/code/f", "/Users/a", node, "darwin")).toBeUndefined();
    expect(protectedFolderWarning("/Users/a/Documents2/f", "/Users/a", node, "darwin")).toBeUndefined();
    expect(protectedFolderWarning("/home/a/Documents/f", "/home/a", node, "linux")).toBeUndefined();
  });
});
