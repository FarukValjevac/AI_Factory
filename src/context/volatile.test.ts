import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPrefixFiles, findVolatile, IGNORE_MARKER } from "./volatile.js";

describe("findVolatile", () => {
  it.each([
    ["Last run: 2026-12-18", "date"],
    ["Started at 14:05", "time of day"],
    ["Session 6224463c-a9e4-42c1-8db0-1f7190b3cd1e", "uuid"],
    ["Today is Friday.", "relative time"],
    ["Branch: !`git branch --show-current`", "command output in the prompt"],
  ])("flags %j as %s", (line, rule) => {
    expect(findVolatile("f.md", line).map((h) => h.rule)).toContain(rule);
  });

  it("passes stable instructions", () => {
    const text =
      "## Must\n- Run `npm run check` before you finish.\n- Dates are ISO 8601 (`YYYY-MM-DD`).\n- Node 22, TypeScript 6.";
    expect(findVolatile("f.md", text)).toEqual([]);
  });

  it("skips lines marked as deliberate examples and reports line numbers", () => {
    expect(findVolatile("f.md", `ok\nBad: 2026-01-01 <!-- ${IGNORE_MARKER} -->`)).toEqual([]);
    expect(findVolatile("f.md", "ok\nBad: 2026-01-01")[0]).toMatchObject({ line: 2, rule: "date" });
  });
});

describe("checkPrefixFiles", () => {
  it("fails a standards file that contains a timestamp", () => {
    const root = mkdtempSync(join(tmpdir(), "prefix-"));
    mkdirSync(join(root, ".claude", "agents"), { recursive: true });
    writeFileSync(join(root, ".claude", "agents", "lead.md"), "# Lead\nGenerated at 2026-12-18 09:00\n");
    writeFileSync(join(root, "AGENTS.md"), "# Stable\n");
    const r = checkPrefixFiles(root, ["AGENTS.md", ".claude/agents/*.md"]);
    expect(r.files).toBe(2);
    expect(r.hits.map((h) => h.rule)).toEqual(["date", "time of day", "relative time"]);
  });

  it("passes this repository", () => {
    const r = checkPrefixFiles(process.cwd(), [
      "AGENTS.md",
      "CLAUDE.md",
      ".claude/agents/*.md",
      ".claude/skills/*/SKILL.md",
      "factory/golden-examples/*.md",
      "factory/templates/*.md",
    ]);
    expect(r.hits).toEqual([]);
  });
});
