import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Failure } from "./failures.js";
import {
  buildWeeklyArgs,
  citedIds,
  digest,
  runWeekly,
  uncitedPullRequests,
  weeklyPrompt,
  type PullRequest,
  type WeeklyDeps,
} from "./weekly.js";

const failures: Failure[] = [
  { id: "ci:7", source: "ci", summary: "CI failure on main", ref: "u" },
  { id: "eval:w/b01", source: "eval", summary: "b01: failed checks: npm test", ref: "f" },
];
const findings = [{ id: "stale:AGENTS.md:3", kind: "stale-path", summary: "gone", ref: "AGENTS.md" }];
const pr = (number: number, body: string): PullRequest => ({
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
const NOW = new Date("2026-12-18T06:00:00Z");

/** `before`: PRs already opened this week; `after`: PRs the run opened. */
function deps(after: PullRequest[], log: string[], before: PullRequest[] = []): WeeklyDeps {
  return {
    claude: (args, env) => {
      log.push(`claude ${args[args.indexOf("--agent") + 1]} headless=${env.FACTORY_HEADLESS}`);
      expect(Number(env.BASH_MAX_TIMEOUT_MS)).toBeGreaterThan(240 * 60_000);
      return ok;
    },
    pullRequests: (label, since) => {
      log.push(`prs ${label} ${since}`);
      return since < NOW.toISOString() ? before : after;
    },
    notify: (event, text) => log.push(`notify ${event}: ${text}`),
    now: () => NOW,
  };
}
const tmp = () => mkdtempSync(join(tmpdir(), "weekly-"));

describe("weekly args", () => {
  it("runs the role headless with a budget, the date only in the message", () => {
    const p = weeklyPrompt("coach", "in.json", "2026-12-18", 2);
    expect(p).toContain("Date: 2026-12-18");
    expect(p).toContain("--label coach");
    const args = buildWeeklyArgs("gardener", p, 10);
    expect(args).toEqual(expect.arrayContaining(["--agent", "gardener", "--max-budget-usd", "10.00"]));
    expect(args).toContain("Bash(gh issue create *)");
    expect(args).not.toContain("--dangerously-skip-permissions");
    expect(args.some((a) => a.includes("gh pr merge"))).toBe(false);
  });
});

describe("citations", () => {
  it("reads `<keyword>: <id>` lines", () => {
    expect(citedIds("Fixes it.\n\nFailure: ci:7\nFailure: eval:w/b01\nno Failure: here", "Failure")).toEqual([
      "ci:7",
      "eval:w/b01",
    ]);
  });

  it("flags PRs that cite nothing from this run's input", () => {
    const prs = [
      pr(1, "Failure: ci:7"),
      pr(2, "Failure: ci:999"),
      pr(3, "no reference"),
      pr(4, "Evidence: ci:7"),
    ];
    expect(uncitedPullRequests(prs, failures, "Failure").map((p) => p.number)).toEqual([2, 3, 4]);
  });
});

describe("runWeekly: coach", () => {
  it("runs the coach on the failures, checks its PRs and sends a digest", () => {
    const root = tmp();
    const log: string[] = [];
    const r = runWeekly(root, "coach", failures, 10, deps([pr(5, "Failure: eval:w/b01")], log));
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
    const input = JSON.parse(readFileSync(join(root, ".factory/runs/weekly/coach/input.json"), "utf8"));
    expect(input).toHaveLength(2);
    expect(existsSync(join(root, ".factory/runs/weekly/coach/run.jsonl"))).toBe(true);
  });

  it("fails when a PR cites no failure", () => {
    const log: string[] = [];
    const r = runWeekly(tmp(), "coach", failures, 10, deps([pr(6, "tidy up")], log));
    expect(r.status).toBe("failed");
    expect(log.at(-1)).toContain("Cite no failure (check them): #6");
  });

  it("skips the model when there is nothing to fix, and still reports", () => {
    const log: string[] = [];
    const r = runWeekly(tmp(), "coach", [], 10, deps([], log));
    expect(r).toMatchObject({ status: "done", costUsd: 0 });
    expect(log.some((l) => l.startsWith("claude"))).toBe(false);
    expect(log.at(-1)).toBe("notify run_finished: Agent Coach: no failures this week.\nNo pull requests.");
  });
});

describe("runWeekly: gardener", () => {
  it("opens at most one PR, citing its evidence", () => {
    const log: string[] = [];
    const r = runWeekly(tmp(), "gardener", findings, 10, deps([pr(8, "Evidence: stale:AGENTS.md:3")], log));
    expect(r.status).toBe("done");
    expect(log).toContain("claude gardener headless=1");
    expect(log.at(-1)).toContain("Context Gardener: 1 finding(s) this week (1 stale-path)");
  });

  it("fails when the run opened more than one PR", () => {
    const log: string[] = [];
    const prs = [pr(8, "Evidence: stale:AGENTS.md:3"), pr(9, "Evidence: stale:AGENTS.md:3")];
    const r = runWeekly(tmp(), "gardener", findings, 10, deps(prs, log));
    expect(r.status).toBe("failed");
    expect(log.at(-1)).toContain("More than 1 pull request(s) in one run.");
  });

  it("skips the week when a gardener PR was already opened in the last 7 days", () => {
    const log: string[] = [];
    const r = runWeekly(tmp(), "gardener", findings, 10, deps([], log, [pr(7, "Evidence: x")]));
    expect(r).toMatchObject({ status: "skipped", costUsd: 0, pullRequests: ["https://x/pull/7"] });
    expect(log[0]).toBe("prs gardener 2026-12-11T06:00:00.000Z");
    expect(log.some((l) => l.startsWith("claude"))).toBe(false);
  });
});

describe("digest", () => {
  it("says when the run did not finish", () => {
    expect(digest("coach", { items: failures, prs: [], uncited: [], tooMany: false, ok: false })).toContain(
      "did not finish cleanly",
    );
  });
});
