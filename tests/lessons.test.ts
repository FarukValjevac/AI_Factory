import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const lessons = readFileSync("factory/lessons.md", "utf8");
const rows = lessons.split("\n").filter((l) => /^\|\s*\d+\s*\|/.test(l));

describe("factory/lessons.md", () => {
  it("has lesson, evidence and promoted-to for every row", () => {
    expect(rows.length).toBeGreaterThan(10);
    for (const row of rows) {
      const cells = row.split(/(?<!\\)\|/).slice(1, -1);
      expect(cells.length, row).toBeGreaterThanOrEqual(4);
      expect(
        cells.every((c) => c.trim().length > 0),
        row,
      ).toBe(true);
    }
  });

  it("gives a reason whenever a lesson is not promoted yet", () => {
    for (const row of rows.filter((r) => /Not yet|Not needed/.test(r)))
      expect(row, row).toMatch(/Not (yet|needed)[^|]*:/);
  });

  it("only points at files that exist", () => {
    const paths = [
      ...lessons.matchAll(/`((?:\.claude|\.github|docs|factory|src)\/[^`\s]+\.(?:md|ts|yml))`/g),
    ].map((m) => m[1]);
    for (const p of paths) expect(existsSync(p as string), p).toBe(true);
  });

  it("is cold context: not a prefix file and not imported by any agent file", () => {
    const config = parse(readFileSync("factory/context-budgets.yml", "utf8")) as { prefix_files: string[] };
    expect(config.prefix_files).not.toContain("factory/lessons.md");
    expect(readFileSync("CLAUDE.md", "utf8")).not.toContain("lessons.md");
    expect(readFileSync("AGENTS.md", "utf8")).not.toMatch(/@factory\/lessons\.md/);
  });
});
