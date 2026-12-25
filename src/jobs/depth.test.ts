import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checksFor, EFFORT_RULES, planDepths } from "./depth.js";

describe("EFFORT_RULES", () => {
  it("limits full reviews to two, and lets the confirmation count as the approval", () => {
    expect(EFFORT_RULES).toMatch(/At most two full reviews per task/);
    expect(EFFORT_RULES).toMatch(/counts as the reviewer's approval wherever these instructions ask for one/);
    expect(EFFORT_RULES).toMatch(/blocker still open or a changed design needs the third review/);
  });

  it("has the Lead tell the reviewer to leave CI alone", () => {
    expect(EFFORT_RULES).toMatch(/say in its message: .*do not look at CI, do not wait for it/);
  });
});

describe("checksFor", () => {
  it("follows the rules: light tests and lint, normal adds review, deep adds security and hidden scenarios", () => {
    expect(checksFor("light")).toEqual({
      run: ["tests", "lint"],
      skip: ["review", "security review", "hidden scenarios"],
    });
    expect(checksFor("normal")).toEqual({
      run: ["tests", "lint", "review"],
      skip: ["security review", "hidden scenarios"],
    });
    expect(checksFor("deep").skip).toEqual([]);
  });
});

describe("planDepths", () => {
  const plan = `# Plan: split by percentage

| #   | Task              | Files   | Verify   | Depth  | Status |
| --- | ----------------- | ------- | -------- | ------ | ------ |
| 1   | Fix a typo        | README  | lint     | light  | todo   |
| 2   | Percentage splits | src/a   | npm test | Normal | todo   |
| 3   | Login rate limit  | src/b   | npm test | deep   | todo   |
| 4   | Something         | src/c   | npm test |        | todo   |
| 5   | Other             | src/d   | npm test | <light, normal or deep> | todo |

## Risks
`;

  it("reads the depth per task; a missing or invalid one is deep", () => {
    expect(planDepths(plan)).toEqual([
      { task: "1", depth: "light", recorded: true },
      { task: "2", depth: "normal", recorded: true },
      { task: "3", depth: "deep", recorded: true },
      { task: "4", depth: "deep", recorded: false },
      { task: "5", depth: "deep", recorded: false },
    ]);
  });

  it("treats every task as deep in a plan without the column", () => {
    expect(planDepths("| # | Task |\n| - | - |\n| 1 | x |")).toEqual([
      { task: "1", depth: "deep", recorded: false },
    ]);
    expect(planDepths("no table")).toEqual([]);
  });

  it("matches the plan template", () => {
    expect(planDepths(readFileSync("factory/templates/plan.md", "utf8"))).toEqual([
      { task: "1", depth: "deep", recorded: false },
    ]);
  });
});
