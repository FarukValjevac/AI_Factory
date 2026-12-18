import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Failure } from "./failures.js";
import {
  buildWeeklyArgs,
  coachDigest,
  runCoach,
  uncitedPullRequests,
  weeklyPrompt,
  type WeeklyDeps,
} from "./weekly.js";

const failures: Failure[] = [
  { id: "ci:7", source: "ci", summary: "CI failure on main", ref: "u" },
  { id: "eval:w/b01", source: "eval", summary: "b01: failed checks: npm test", ref: "f" },
];
const pr = (number: number, body: string) => ({
  number,
  html_url: `https://x/pull/${number}`,
  title: `fix ${number}`,
  body,
});
const ok = JSON.stringify({
  type: "result",
  subtype: "success",
  is_error: false,
  total_cost_usd: 1.25,
  result: "done",
});

function deps(prs: ReturnType<typeof pr>[], log: string[]): WeeklyDeps {
  return {
    claude: (args, env) => {
      log.push(`claude ${args[args.indexOf("--agent") + 1]} headless=${env.FACTORY_HEADLESS}`);
      return ok;
    },
    pullRequests: (label, since) => {
      log.push(`prs ${label} ${since}`);
      return prs;
    },
    notify: (event, text) => log.push(`notify ${event}: ${text}`),
    now: () => new Date("2026-12-18T06:00:00Z"),
  };
}

describe("weekly args", () => {
  it("runs the role headless with a budget, the date only in the message", () => {
    const p = weeklyPrompt("coach", "in.json", "2026-12-18", 2);
    expect(p).toContain("Date: 2026-12-18");
    expect(p).toContain("--label coach");
    const args = buildWeeklyArgs("coach", p, 10);
    expect(args).toEqual(expect.arrayContaining(["--agent", "coach", "--max-budget-usd", "10.00"]));
    expect(args).toContain("Bash(gh issue create *)");
    expect(args).not.toContain("--dangerously-skip-permissions");
    expect(args.some((a) => a.includes("gh pr merge"))).toBe(false);
  });
});

describe("uncitedPullRequests", () => {
  it("flags PRs that cite no failure from this run", () => {
    const prs = [pr(1, "Failure: ci:7"), pr(2, "Failure: ci:999"), pr(3, "no reference")];
    expect(uncitedPullRequests(prs, failures).map((p) => p.number)).toEqual([2, 3]);
  });
});

describe("runCoach", () => {
  it("runs the coach on the failures, checks its PRs and sends a digest", () => {
    const root = mkdtempSync(join(tmpdir(), "coach-"));
    const log: string[] = [];
    const r = runCoach(root, failures, 10, deps([pr(5, "Failure: eval:w/b01")], log));
    expect(r).toMatchObject({
      status: "done",
      costUsd: 1.25,
      pullRequests: ["https://x/pull/5"],
      uncited: [],
    });
    expect(log[0]).toBe("claude coach headless=1");
    expect(log[1]).toBe("prs coach 2026-12-18T06:00:00.000Z");
    expect(log[2]).toContain("notify run_finished: Agent Coach: 2 failure(s) this week (1 ci, 1 eval)");
    expect(log[2]).toContain("https://x/pull/5");
    const input = JSON.parse(readFileSync(join(root, ".factory/runs/weekly/coach/failures.json"), "utf8"));
    expect(input).toHaveLength(2);
    expect(existsSync(join(root, ".factory/runs/weekly/coach/run.jsonl"))).toBe(true);
  });

  it("fails when a PR cites no failure", () => {
    const log: string[] = [];
    const r = runCoach(mkdtempSync(join(tmpdir(), "coach-")), failures, 10, deps([pr(6, "tidy up")], log));
    expect(r.status).toBe("failed");
    expect(log.at(-1)).toContain("Cite no failure (check them): #6");
  });

  it("skips the model when there is nothing to fix, and still reports", () => {
    const log: string[] = [];
    const r = runCoach(mkdtempSync(join(tmpdir(), "coach-")), [], 10, deps([], log));
    expect(r).toMatchObject({ status: "done", costUsd: 0 });
    expect(log.some((l) => l.startsWith("claude"))).toBe(false);
    expect(log.at(-1)).toBe("notify run_finished: Agent Coach: no failures this week.\nNo pull requests.");
  });
});

describe("coachDigest", () => {
  it("says when the run did not finish", () => {
    expect(coachDigest(failures, [], [], false)).toContain("did not finish cleanly");
  });
});
