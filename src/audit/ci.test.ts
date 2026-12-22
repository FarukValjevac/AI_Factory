import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ciOnPullRequests, ciRule } from "./ci.js";

function project(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "ci-"));
  mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
  return dir;
}
const workflow = (on: string, run = "npm test") =>
  project({ ".github/workflows/ci.yml": `${on}\njobs:\n  a:\n    steps:\n      - run: ${run}\n` });

describe("running CI", () => {
  it.each([
    "on: pull_request",
    "on: [push, pull_request]",
    "on:\n  pull_request:\n  push:\n    branches: [main]",
    "on:\n  push:",
  ])("accepts %j", (on) => {
    expect(ciOnPullRequests(workflow(on)).ok).toBe(true);
    expect(ciRule(workflow(on))).toBeUndefined();
  });

  it.each([
    "on: workflow_dispatch",
    "# paused\non:\n  workflow_dispatch:\n  # pull_request:",
    "on:\n  push:\n    branches: [main]",
    "on:\n  schedule:\n    - cron: '0 3 * * *'",
    "on: [",
  ])("does not accept %j", (on) => {
    expect(ciOnPullRequests(workflow(on)).ok).toBe(false);
    expect(ciRule(workflow(on))).toContain("first task");
  });

  it("does not take a workflow without checks for CI, but accepts other providers", () => {
    expect(ciOnPullRequests(workflow("on: pull_request", "echo label")).ok).toBe(false);
    expect(ciOnPullRequests(project({}))).toEqual({ ok: false, detail: "no CI configuration" });
    expect(ciOnPullRequests(project({ ".gitlab-ci.yml": "test: {}" })).ok).toBe(true);
  });

  it("holds for this repository", () => {
    expect(ciOnPullRequests(resolve(".")).detail).toContain("ci.yml");
  });
});
