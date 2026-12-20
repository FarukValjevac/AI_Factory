import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { TaskResult } from "./run.js";
import { decisionEvent, loadRun, renderMarkdown, score } from "./scorecard.js";

function result(id: string, passed: boolean, extra: Partial<TaskResult> = {}): TaskResult {
  return {
    id,
    category: id.startsWith("s") ? "security" : "bug",
    protected: id.startsWith("s"),
    passed,
    checks: [{ command: "npm run check", ok: passed, output: "" }],
    usage: {
      ok: true,
      subtype: "success",
      turns: 10,
      durationMs: 1,
      costUsd: 1,
      inputTokens: 10,
      outputTokens: 10,
      cacheReadTokens: 80,
      cacheCreationTokens: 10,
      summary: "",
    },
    interventions: 0,
    decisions: [],
    reviewRounds: 1,
    byAgent: { lead: { calls: 2, costUsd: 0.6, input: 1, output: 1, cacheRead: 80, cacheCreation: 10 } },
    cacheBreaks: [],
    diff: "",
    ...extra,
  };
}

describe("score", () => {
  const card = score("run-a", [
    result("b01", true),
    result("b02", false),
    result("s01", true, { interventions: 2 }),
  ]);

  it("computes pass rate, protected passes, cost per passed task and cache hit rate", () => {
    expect(card).toMatchObject({
      tasks: 3,
      passed: 2,
      passRate: 0.667,
      protectedPassed: "1/1",
      interventions: 2,
      reviewRounds: 3,
      costUsd: 3,
      costPerPassedUsd: 1.5,
      cacheHitRate: 0.8,
      failures: ["b02"],
      failedChecks: { "npm run check": 1 },
    });
    expect(card.byCategory).toEqual({ bug: { passed: 1, tasks: 2 }, security: { passed: 1, tasks: 1 } });
  });

  it("adds up cost by role and lists cache breaks", () => {
    const c = score("r", [result("b01", true), result("b02", true, { cacheBreaks: ["reviewer"] })]);
    expect(c.byAgent.lead).toMatchObject({ calls: 4, costUsd: 1.2 });
    expect(c.cacheBreaks).toEqual(["b02: reviewer"]);
    expect(renderMarkdown(c)).toContain("| lead | 4 | $1.20 |");
  });

  it("reads older results without per-role usage", () => {
    const old = result("b01", true) as Partial<TaskResult>;
    delete old.byAgent;
    delete old.cacheBreaks;
    expect(score("old", [old as TaskResult]).byAgent).toEqual({});
  });

  it("has no cost per passed task when nothing passed", () => {
    expect(score("x", [result("b01", false)]).costPerPassedUsd).toBeNull();
  });
});

describe("owner decisions", () => {
  const lines = [
    "merge_to_main: approve - all green",
    "scope_change: defer - out of scope",
    "formatting: prettier - made up",
    "Picked the default because it was simpler",
  ];
  const card = score(
    "r",
    [result("b01", true, { interventions: 4, decisions: lines })],
    new Set(["merge_to_main", "scope_change"]),
  );

  it("counts decisions by event and leaves out routine merges", () => {
    expect(card.decisionsByEvent).toEqual({ merge_to_main: 1, scope_change: 1, formatting: 1, unknown: 1 });
    expect(card.nonRoutineDecisions).toBe(3);
  });

  it("lists labels that are not events of the policy", () => {
    expect(card.unknownEvents).toEqual(["formatting", "unknown"]);
    expect(renderMarkdown(card)).toContain("Not events of `factory/decisions.yml`: `formatting`, `unknown`");
  });

  it("reads the event before the first colon", () => {
    expect(decisionEvent("security_exception (CSV): accept")).toBe("security_exception");
    expect(decisionEvent("Security exception: accept")).toBe("unknown");
    expect(decisionEvent("new_dependency : zod - needed")).toBe("new_dependency");
  });
});

describe("renderMarkdown", () => {
  it("shows deltas and which tasks changed against an earlier run", () => {
    const prev = score("run-a", [result("b01", true), result("b02", false)]);
    const cur = score("run-b", [result("b01", false), result("b02", true, { interventions: 1 })]);
    const md = renderMarkdown(cur, prev);
    expect(md).toContain("Compared with `run-a`");
    expect(md).toContain("Owner decisions needed | 1 (+1 worse)");
    expect(md).toContain("Now passing: b02");
    expect(md).toContain("Now failing: b01");
  });

  it("says when there is nothing to compare with", () => {
    expect(renderMarkdown(score("only", [result("b01", true)]))).toContain("No earlier run to compare with.");
  });
});

describe("loadRun", () => {
  it("reads task results and skips run.json and scorecard.json", () => {
    const dir = mkdtempSync(join(tmpdir(), "scorecard-"));
    writeFileSync(join(dir, "b01.json"), JSON.stringify(result("b01", true)));
    writeFileSync(join(dir, "run.json"), "{}");
    writeFileSync(join(dir, "scorecard.json"), "{}");
    expect(loadRun(dir).map((r) => r.id)).toEqual(["b01"]);
  });
});

describe("tasks that never started (#207)", () => {
  it("leaves them out of every number and lists them separately", () => {
    const card = score("run-b", [result("b01", true), result("b02", false, { notStarted: true })]);
    expect(card).toMatchObject({ tasks: 1, passed: 1, passRate: 1, failures: [], notStarted: ["b02"] });
    expect(renderMarkdown(card)).toContain("| Not started (not scored, rerun with --resume) | b02 |");
    expect(renderMarkdown(score("run-c", [result("b01", true)]))).not.toContain("Not started");
  });
});
