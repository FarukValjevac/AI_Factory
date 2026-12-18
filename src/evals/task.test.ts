import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadTasks, TaskSchema } from "./task.js";

const evalsRoot = join(process.cwd(), "evals");

describe("eval tasks", () => {
  const tasks = loadTasks(evalsRoot);

  it("has 28 tasks across all four categories", () => {
    expect(tasks).toHaveLength(28);
    expect(new Set(tasks.map((t) => t.category))).toEqual(
      new Set(["bug", "feature", "refactor", "security"]),
    );
  });

  it("marks the security cases as protected", () => {
    expect(tasks.filter((t) => t.category === "security").every((t) => t.protected)).toBe(true);
  });

  it("has a hard subset (h*) of at least 6 tasks", () => {
    expect(loadTasks(evalsRoot, ["h"]).length).toBeGreaterThanOrEqual(6);
  });

  it("filters by id prefix", () => {
    expect(loadTasks(evalsRoot, ["b0"]).every((t) => t.id.startsWith("b0"))).toBe(true);
  });
});

describe("TaskSchema", () => {
  it("requires at least one check", () => {
    const t = {
      id: "b99-x",
      category: "bug",
      title: "t",
      fixture: "f",
      prompt: "p",
      budget_usd: 1,
      hidden_tests: "x",
    };
    expect(TaskSchema.safeParse({ ...t, checks: [] }).success).toBe(false);
    expect(TaskSchema.safeParse({ ...t, checks: ["npm test"] }).success).toBe(true);
  });
});
