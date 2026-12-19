import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const TEMPLATE = "factory/templates/failure-triage.md";
const template = readFileSync(TEMPLATE, "utf8");
const CATEGORIES = ["knowledge", "skill", "overload", "judgment"];

describe(TEMPLATE, () => {
  it("defines every category with a symptom and a fix type", () => {
    for (const c of CATEGORIES) {
      const row = template.split("\n").find((l) => l.startsWith(`| ${c} `));
      expect(row, c).toBeDefined();
      expect(row?.split("|").filter((cell) => cell.trim()).length, c).toBe(4);
    }
  });

  it("has an example for every category", () => {
    for (const c of CATEGORIES) expect(template, c).toMatch(new RegExp(`^- ${c}: .+ Fix: .+`, "m"));
  });

  it("has a record that names its source, category, fix and proof", () => {
    for (const field of ["Source", "Category", "Fix type", "Proof", "Lesson"])
      expect(template).toMatch(new RegExp(`^- ${field}: `, "m"));
  });

  it("is used by the Reviewer and the Coach", () => {
    // The Reviewer reads it from the factory home ($FACTORY_HOME/templates/).
    expect(readFileSync(".claude/agents/reviewer.md", "utf8")).toContain(TEMPLATE.replace("factory/", ""));
    expect(readFileSync(".claude/agents/coach.md", "utf8")).toContain(TEMPLATE);
    expect(readFileSync("factory/templates/review.md", "utf8")).toContain(TEMPLATE);
  });
});
