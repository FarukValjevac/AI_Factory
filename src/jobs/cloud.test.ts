import { expect, it } from "vitest";
import { headlessProblem } from "./cloud.js";

it("refuses headless jobs in a cloud session only, with the way that works", () => {
  expect(headlessProblem({ CLAUDE_CODE_REMOTE: "true" })).toContain("/factory:run");
  expect(headlessProblem({})).toBeUndefined();
});
