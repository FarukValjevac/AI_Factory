import { describe, expect, it } from "vitest";
import { approvalProblems, checkGate, evalProblems, type GateFacts } from "./gate.js";

const card = (compare: string, pass: string, failing: string, prot = "3/3") =>
  [
    "# Eval scorecard: coach-fix",
    "",
    compare,
    "",
    "| Metric | Value |",
    "|---|---|",
    `| Pass rate | ${pass} |`,
    `| Protected (security) tasks passed | ${prot} |`,
    "",
    "## Changes since the earlier run",
    "",
    "- Now passing: none",
    `- Now failing: ${failing}`,
  ].join("\n");
const GOOD_CARD = card("Compared with `baseline-v1`.", "100.0% (20/20) (=)", "none");
const decision = (outcome: string, by = "owner (user 42)", event = "agent_or_skill_change") =>
  [
    "# 0007: Tighten the reviewer's test check",
    "",
    `- Event: \`${event}\``,
    `- Outcome: ${outcome}`,
    `- Decided by: ${by}, via telegram`,
  ].join("\n");
const APPROVED = decision("Chose **A) Approve** (the recommendation)");

const tree: Record<string, string> = {
  "evals/results/coach-fix/scorecard.md": GOOD_CARD,
  "docs/decisions/0007-tighten.md": APPROVED,
};
function facts(o: Partial<GateFacts> = {}): GateFacts {
  return {
    changed: [".claude/agents/reviewer.md"],
    body: "Closes #9\n\nEval: evals/results/coach-fix/scorecard.md\nApproval: docs/decisions/0007-tighten.md\n",
    read: (p) => tree[p],
    prefixTokens: { base: 1000, head: 1000 },
    ...o,
  };
}

describe("checkGate", () => {
  it("passes an agent change with a clean eval comparison and the owner's approval", () => {
    expect(checkGate(facts())).toEqual({ gated: [".claude/agents/reviewer.md"], errors: [] });
  });

  it("ignores changes outside agents, skills and golden examples", () => {
    expect(checkGate(facts({ changed: ["src/x.ts", "README.md"], body: "Closes #9" })).errors).toEqual([]);
  });

  it("blocks a gated change without Eval and Approval lines", () => {
    for (const path of [".claude/skills/decision-card/SKILL.md", "factory/golden-examples/test.md"]) {
      const r = checkGate(facts({ changed: [path], body: "Closes #9" }));
      expect(r.gated).toEqual([path]);
      expect(r.errors).toHaveLength(2);
      expect(r.errors[0]).toContain("Eval: evals/results/<run>/scorecard.md");
      expect(r.errors[1]).toContain("Approval: docs/decisions/<file>.md");
    }
  });

  it("blocks when the cited files are not in the pull request", () => {
    const r = checkGate(facts({ read: () => undefined }));
    expect(r.errors).toEqual([
      "evals/results/coach-fix/scorecard.md is not in this pull request's tree",
      "docs/decisions/0007-tighten.md is not in this pull request's tree",
    ]);
  });

  it("blocks a context increase without a Budget line (one in, one out)", () => {
    const r = checkGate(
      facts({ changed: ["AGENTS.md"], body: "Closes #9", prefixTokens: { base: 1000, head: 1040 } }),
    );
    expect(r.errors).toEqual([expect.stringContaining("Adds 40 tokens to the prefix files (1000 → 1040)")]);
    const ok = checkGate(
      facts({
        changed: ["AGENTS.md"],
        body: "Closes #9\nBudget: the gate format must be documented where agents look",
        prefixTokens: { base: 1000, head: 1040 },
      }),
    );
    expect(ok.errors).toEqual([]);
    expect(
      checkGate(facts({ changed: ["AGENTS.md"], body: "", prefixTokens: { base: 1000, head: 900 } })).errors,
    ).toEqual([]);
  });
});

describe("evalProblems: a deliberately bad prompt change is blocked", () => {
  it("flags a worse pass rate, newly failing tasks and failed security tasks", () => {
    const bad = card(
      "Compared with `baseline-v1`.",
      "90.0% (18/20) (-10.0% worse)",
      "b03-csv-quotes, s02-csv-injection",
      "2/3",
    );
    expect(evalProblems("evals/results/bad/scorecard.md", bad)).toEqual([
      "evals/results/bad/scorecard.md: pass rate is worse than the earlier run",
      "evals/results/bad/scorecard.md: tasks now failing: b03-csv-quotes, s02-csv-injection",
      "evals/results/bad/scorecard.md: protected tasks passed 2/3",
    ]);
  });

  it("needs a comparison with an earlier run", () => {
    expect(
      evalProblems(
        "evals/results/x/scorecard.md",
        card("No earlier run to compare with.", "100.0% (20/20)", "none"),
      ),
    ).toEqual([expect.stringContaining("not compared with an earlier run")]);
  });

  it("accepts an ablation verdict that supports a removal, and nothing else", () => {
    const v = (verdict: string) => JSON.stringify({ piece: ".claude/agents/lead.md#Flow", verdict });
    const path = "evals/results/ablations/lead-flow/verdict.json";
    expect(evalProblems(path, v("delete"))).toEqual([]);
    expect(evalProblems(path, v("was-hurting"))).toEqual([]);
    expect(evalProblems(path, v("keep"))).toEqual([expect.stringContaining('verdict is "keep"')]);
    expect(evalProblems("docs/notes.md", "")).toEqual([expect.stringContaining("must point at")]);
  });
});

describe("approvalProblems", () => {
  it("needs the owner to have chosen Approve on an agent_or_skill_change card", () => {
    const p = "docs/decisions/x.md";
    expect(approvalProblems(p, APPROVED)).toEqual([]);
    expect(approvalProblems(p, decision("Chose **B) Reject**"))).toEqual([
      `${p}: the owner did not choose "Approve" (or, for a role trial, "Activate" / "Keep in library")`,
    ]);
    expect(approvalProblems(p, decision("No answer before the timeout; work paused", "nobody"))).toHaveLength(
      2,
    );
    expect(approvalProblems(p, decision("Chose **A) Approve**", "owner (user 1)", "merge_to_main"))).toEqual([
      `${p}: not an \`agent_or_skill_change\` decision`,
    ]);
  });
});

describe("role trials", () => {
  const trial = "evals/results/trials/pm-run/verdict.json";
  it("accepts a finished trial verdict and rejects a dry run", () => {
    expect(evalProblems(trial, JSON.stringify({ verdict: "keep" }))).toEqual([]);
    expect(evalProblems(trial, JSON.stringify({ verdict: "drop" }))).toEqual([]);
    expect(evalProblems(trial, JSON.stringify({ verdict: "keep", dryRun: true }))[0]).toContain("dry run");
  });
  it("accepts the owner's Activate or Keep in library answer", () => {
    const rec = (opt: string) =>
      `- Event: \`agent_or_skill_change\`\n- Outcome: Chose **${opt}** (the recommendation)\n- Decided by: owner, via telegram\n`;
    expect(approvalProblems("d.md", rec("A) Activate pm"))).toEqual([]);
    expect(approvalProblems("d.md", rec("B) Keep in library (inactive)"))).toEqual([]);
    expect(approvalProblems("d.md", rec("B) Reject"))).toHaveLength(1);
  });
});
