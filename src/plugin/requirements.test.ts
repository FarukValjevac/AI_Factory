import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { githubProblem, missingRequirements, NO_REMOTE, type GhRunner } from "./requirements.js";

const gh =
  (version: string | null, loggedIn = true): GhRunner =>
  (...args) =>
    args[0] === "--version"
      ? { status: version ? 0 : null, stdout: version && `gh version ${version} (2025-01-01)\n` }
      : { status: loggedIn ? 0 : 1, stdout: "" };

describe("requirements", () => {
  it("says in one sentence what is missing and what to do", () => {
    expect(githubProblem(gh(null))).toMatch(/^The GitHub CLI \(gh\) is missing\. Install it/);
    expect(githubProblem(gh("2.45.0"))).toMatch(/is version 2\.45, the factory needs 2\.72 or newer/);
    expect(githubProblem(gh("2.72.0", false))).toMatch(/not logged in\. Run: gh auth login/);
    expect(githubProblem(gh("2.72.0"))).toBeUndefined();
    expect(githubProblem(gh("3.0.1"))).toBeUndefined();
  });

  it("lists every missing thing at once", () => {
    expect(missingRequirements(undefined, gh(null))).toHaveLength(2);
    expect(missingRequirements(undefined, gh("2.80.0"))).toEqual([NO_REMOTE]);
    expect(missingRequirements("me/app", gh("2.80.0"))).toEqual([]);
  });
});

describe("the SessionStart hook", () => {
  const { hooks } = JSON.parse(readFileSync("plugin/hooks.json", "utf8")) as {
    hooks: { SessionStart: { hooks: { command: string }[] }[] };
  };
  const command = hooks.SessionStart[0]!.hooks[0]!.command;
  const run = (PATH: string) => spawnSync("/bin/sh", ["-c", command], { env: { PATH }, encoding: "utf8" });

  it("warns that the guards are off without Node.js, and is silent with it", () => {
    const without = run("/nonexistent");
    expect(without.status).toBe(0);
    expect((JSON.parse(without.stdout) as { systemMessage: string }).systemMessage).toMatch(
      /Node\.js 22\.13 or newer.*guards are NOT running/,
    );
    expect(run(process.env.PATH ?? "").stdout).toBe("");
  });
});
