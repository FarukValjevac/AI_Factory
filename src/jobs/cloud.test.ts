import { describe, expect, it } from "vitest";
import { headlessProblem } from "./cloud.js";

describe("headless jobs in a cloud session", () => {
  it("are refused, with the way that works", () => {
    expect(headlessProblem({ CLAUDE_CODE_REMOTE: "true" })).toContain("/factory:run");
  });

  it("run on a computer, and with a sign-in of their own", () => {
    expect(headlessProblem({})).toBeUndefined();
    expect(headlessProblem({ CLAUDE_CODE_REMOTE: "true", ANTHROPIC_API_KEY: "k" })).toBeUndefined();
    expect(headlessProblem({ CLAUDE_CODE_REMOTE: "true", CLAUDE_CODE_OAUTH_TOKEN: "t" })).toBeUndefined();
  });
});
