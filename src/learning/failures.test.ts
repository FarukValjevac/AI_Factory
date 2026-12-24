import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { ciFailures, evalFailures, overrideFailures, reviewFailures, useFailures } from "./failures.js";

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "failures-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
const all = () => true;

describe("evalFailures", () => {
  const root = repo({
    "evals/results/week/scorecard.json": JSON.stringify({ failures: ["b01-x", "f02-y"] }),
    "evals/results/week/b01-x.json": JSON.stringify({
      checks: [
        { command: "npm test", ok: false },
        { command: "npm run lint", ok: true },
      ],
    }),
    "evals/results/week/f02-y.json": JSON.stringify({ checks: [], usage: { subtype: "error_max_turns" } }),
    "evals/results/old/scorecard.json": JSON.stringify({ failures: ["b03-z"] }),
  });

  it("lists failed tasks of recent runs with the failed checks", () => {
    const f = evalFailures(root, (p) => p.includes("/week/"));
    expect(f.map((x) => x.id)).toEqual(["eval:week/b01-x", "eval:week/f02-y"]);
    expect(f[0]?.summary).toBe("b01-x: failed checks: npm test");
    expect(f[1]?.summary).toBe("f02-y: run ended: error_max_turns");
  });

  it("skips runs outside the window", () => {
    expect(evalFailures(root, () => false)).toEqual([]);
  });
});

describe("ciFailures", () => {
  it("keeps failed and timed-out runs only", () => {
    const run = (id: number, conclusion: string | null) => ({
      id,
      name: "CI",
      head_branch: "main",
      html_url: `u/${id}`,
      conclusion,
    });
    const f = ciFailures([run(1, "success"), run(2, "failure"), run(3, "timed_out"), run(4, null)]);
    expect(f.map((x) => x.id)).toEqual(["ci:2", "ci:3"]);
    expect(f[0]).toMatchObject({ source: "ci", summary: "CI failure on main", ref: "u/2" });
  });

  it("skips runs whose jobs never started (an Actions limit, not a code failure)", () => {
    const run = (id: number) => ({
      id,
      name: "CI",
      head_branch: "x",
      html_url: `u/${id}`,
      conclusion: "failure",
    });
    const f = ciFailures([run(1), run(2)], (id) => id === 1);
    expect(f.map((x) => x.id)).toEqual(["ci:2"]);
  });
});

describe("reviewFailures", () => {
  it("reports blockers and majors of reviews that requested changes", () => {
    const root = repo({
      "jobs/42-csv/review-1.md": [
        "## Verdict",
        "",
        "changes-requested",
        "",
        "| Severity | Category | Location | Finding | Fix |",
        "| --- | --- | --- | --- | --- |",
        "| blocker | skill | `a.ts:3` | org from query | use session |",
        "| minor | - | `a.ts:9` | name | rename |",
      ].join("\n"),
      "jobs/42-csv/review-2.md": "## Verdict\n\napprove\n",
      // One file per task: a later round approves and keeps the row.
      "jobs/43-x/review-1.md":
        "Round: 2\n\n## Verdict\n\napprove\n\n| major | skill | `b.ts:1` | copy | reuse | fixed |\n",
    });
    const f = reviewFailures(root, all);
    expect(f.map((x) => x.id)).toEqual(["review:42-csv/review-1", "review:43-x/review-1"]);
    expect(f[0]?.id).toBe("review:42-csv/review-1");
    expect(f[0]?.summary).toBe("blocker · skill · `a.ts:3` · org from query · use session");
  });
});

describe("overrideFailures", () => {
  it("reports decisions where the owner did not take the recommendation", () => {
    const root = repo({
      "decision-log/0001-a.md": "# 0001: A\n\n- Outcome: Chose **A) x** (the recommendation)\n",
      "decision-log/0002-b.md": "# 0002: B\n\n- Outcome: Chose **B) y**\n",
      "decision-log/0003-c.md": '# 0003: C\n\n- Outcome: Asked to discuss: "why?"\n',
      "decision-log/0004-d.md": "# 0004: D\n\n- Outcome: No answer before the timeout\n",
    });
    expect(overrideFailures(root, all).map((f) => f.id)).toEqual(["override:0002-b", "override:0003-c"]);
  });
});

describe("useFailures", () => {
  it("points the Coach at the issue that is already open", () => {
    const [f] = useFailures([{ number: 7, title: "The gate hangs", html_url: "https://x/7" }]);
    expect(f).toMatchObject({ id: "use:7", source: "use", ref: "https://x/7" });
    expect(f!.summary).toContain("#7");
  });
});
