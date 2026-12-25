import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ciState,
  gateCommands,
  mergeBlockers,
  type MergeFacts,
  ownerApprovedMerge,
  type PullRequest,
  readReview,
  renderGate,
  runCheck,
  runChecks,
  watchFiles,
} from "./gate.js";

const green = [{ name: "test", status: "COMPLETED", conclusion: "SUCCESS" }];
const pr: PullRequest = {
  number: 7,
  state: "OPEN",
  isDraft: false,
  mergeable: "MERGEABLE",
  headRefName: "7-x",
  headRefOid: "a".repeat(40),
  baseRefName: "main",
  isCrossRepository: false,
  statusCheckRollup: green,
};
const review = (verdict: string) =>
  `# Review: task 1\n\nCommit: \`${"a".repeat(8)}\`\n\n## Verdict\n\n${verdict}\n\n## Findings\n`;
const ready: MergeFacts = {
  pr,
  defaultBranch: "main",
  depth: "normal",
  reviews: [review("approve")],
  reviewedNow: () => true,
  policy: "never",
  ownerApproved: false,
  headless: false,
};

describe("mergeBlockers", () => {
  it("lets a reviewed, green pull request through", () => expect(mergeBlockers(ready)).toEqual([]));

  it.each<[string, Partial<MergeFacts>, RegExp]>([
    [
      "running CI",
      { pr: { ...pr, statusCheckRollup: [{ status: "IN_PROGRESS" }, ...green] } },
      /still running/,
    ],
    [
      "red CI",
      { pr: { ...pr, statusCheckRollup: [...green, { status: "COMPLETED", conclusion: "FAILURE" }] } },
      /CI is red/,
    ],
    ["no CI", { pr: { ...pr, statusCheckRollup: [] } }, /no CI check/],
    ["conflicts", { pr: { ...pr, mergeable: "CONFLICTING" } }, /conflicts/],
    ["a draft", { pr: { ...pr, isDraft: true } }, /draft/],
    ["no review", { reviews: [] }, /no review/],
    ["no known depth and no review", { depth: undefined, reviews: [] }, /no review/],
    ["requested changes", { reviews: [review("changes-requested")] }, /does not approve/],
    ["an unfilled template", { reviews: [review("approve | changes-requested")] }, /does not approve/],
    ["a change after the review", { reviewedNow: () => false }, /as it is now/],
    ["a review without a commit", { reviews: ["## Verdict\n\napprove\n"] }, /as it is now/],
    ["an open owner decision", { policy: "ask" }, /asks the owner/],
    ["a headless job", { headless: true }, /headless/],
  ])("refuses with %s", (_, change, why) => {
    const b = mergeBlockers({ ...ready, ...change });
    expect(b).toHaveLength(1);
    expect(b[0]).toMatch(why);
  });

  it("needs no review at light depth, and takes the owner's yes", () => {
    expect(mergeBlockers({ ...ready, depth: "light", reviews: [] })).toEqual([]);
    expect(mergeBlockers({ ...ready, policy: "ask", ownerApproved: true })).toEqual([]);
  });

  it("counts the round that saw this change, not an earlier one", () => {
    const first = review("changes-requested").replace("aaaaaaaa", "bbbbbbbb");
    const facts = { ...ready, reviewedNow: (c: string) => c.startsWith("a") };
    expect(mergeBlockers({ ...facts, reviews: [first, review("approve")] })).toEqual([]);
    expect(mergeBlockers({ ...facts, reviews: [first] })).toHaveLength(1);
  });

  it("takes the Lead's confirmation only when no review saw the change as it is now", () => {
    const old = `Round: 2 · Commit: \`bbbbbbbb\`\n\n## Verdict\n\nchanges-requested\n\n| Severity | Location | Status |\n| --- | --- | --- |\n| major | \`a.ts:1\` | open |\n`;
    const confirmation =
      "Commit: `aaaaaaaa`\nDesign: unchanged\n\n| Finding | Fix | Test |\n| --- | --- | --- |\n| `a.ts:1` | x | `a.test.ts` |\n";
    const facts = { ...ready, reviewedNow: (c: string) => c.startsWith("a"), taskReview: old };
    expect(mergeBlockers({ ...facts, reviews: [old], confirmation })).toEqual([]);
    expect(mergeBlockers({ ...facts, reviews: [old] })).toEqual([expect.stringMatching(/as it is now/)]);
    expect(mergeBlockers({ ...facts, reviews: [], confirmation })).toEqual(["there is no review"]);
    expect(mergeBlockers({ ...facts, reviews: [review("changes-requested")], confirmation })).toEqual([
      "the review does not approve it",
    ]);
    const red = { ...pr, statusCheckRollup: [{ status: "COMPLETED", conclusion: "FAILURE" }] };
    expect(mergeBlockers({ ...facts, pr: red, reviews: [old], confirmation })).toEqual(["CI is red"]);
  });

  it("takes the gate instead of CI only for a task branch, at the same commit", () => {
    const gate = { task: "1", commit: pr.headRefOid, pass: true, checks: [], watch: [] };
    const task = { ...pr, baseRefName: "7-job", statusCheckRollup: [] };
    expect(mergeBlockers({ ...ready, pr: task, gate, policy: "ask", headless: true })).toEqual([]);
    expect(mergeBlockers({ ...ready, pr: task, gate: { ...gate, commit: "b" } })).toHaveLength(1);
    expect(mergeBlockers({ ...ready, pr: { ...pr, statusCheckRollup: [] }, gate })).toHaveLength(1);
  });
});

it("reads commit statuses, and does not call skipped checks green", () => {
  expect(ciState({ statusCheckRollup: [{ state: "SUCCESS" }] })).toBe("green");
  expect(ciState({ statusCheckRollup: [{ state: "PENDING" }] })).toBe("pending");
  expect(ciState({ statusCheckRollup: [{ status: "COMPLETED", conclusion: "SKIPPED" }] })).toBe("none");
});

it("reads the verdict and commit as reviewers write them", () => {
  const t =
    "Diff: `git diff origin/main...origin/97-x` (head `279ab4e5`)\n\n## Verdict\n\n**approve**\n\nFine.\n";
  expect(readReview(t)).toEqual({ approved: true, commit: "279ab4e5" });
  expect(readReview("## Verdict\n\nnot approved\n").approved).toBe(false);
});

it("finds the owner's yes for this pull request only", () => {
  const d = mkdtempSync(join(tmpdir(), "log-"));
  const entry = (outcome: string, by = "owner, on Telegram") =>
    `# 0001: Merge PR #82?\n\n- Event: \`merge_to_main\`\n- Outcome: ${outcome}\n- Decided by: ${by}\n`;
  const file = join(d, "0001-merge.md");
  writeFileSync(file, entry("Chose **A) Merge now**"));
  expect(ownerApprovedMerge(d, 82)).toBe(true);
  expect(ownerApprovedMerge(d, 8)).toBe(false);
  for (const no of [
    entry("Chose **B) Run CI first**"),
    entry("No answer: paused"),
    entry("Chose **A) Merge**", "lead"),
  ]) {
    writeFileSync(file, no);
    expect(ownerApprovedMerge(d, 82)).toBe(false);
  }
});

describe("the gate", () => {
  it("takes the fast scripts, never the build, else the home's check", () => {
    const d = mkdtempSync(join(tmpdir(), "gate-"));
    expect(gateCommands(d, "make test")).toEqual(["make test"]);
    expect(gateCommands(d)).toEqual([]);
    writeFileSync(join(d, "package.json"), JSON.stringify({ scripts: { build: "x", test: "x", lint: "x" } }));
    expect(gateCommands(d, "make test")).toEqual(["npm run -s lint", "npm run -s test"]);
  });

  it("points the reviewer at changed checks and tests, not at new tests", () => {
    const diff = [
      "M\t.github/workflows/ci.yml",
      "M\tpackage.json",
      "D\tsrc/a.test.ts",
      "A\tsrc/b.test.ts",
      "M\tsrc/a.ts",
      "M\te2e/login.spec.ts",
    ].join("\n");
    expect(watchFiles(diff)).toEqual([
      ".github/workflows/ci.yml",
      "package.json",
      "src/a.test.ts (deleted)",
      "e2e/login.spec.ts",
    ]);
  });

  it("reports a failing check with its output", async () => {
    const d = mkdtempSync(join(tmpdir(), "gate-"));
    mkdirSync(join(d, "x"));
    const c = await runCheck("echo broken && exit 3", d);
    expect(c).toMatchObject({ ok: false, log: "broken" });
    expect(renderGate({ task: "1", commit: "abc", pass: false, checks: [c], watch: [] })).toContain("broken");
    expect((await runCheck("true", d)).ok).toBe(true);
  });

  it("runs the checks in turn on a busy machine", async () => {
    const d = mkdtempSync(join(tmpdir(), "gate-"));
    // The second only passes when the first is done.
    const checks = await runChecks(["sleep 0.3 && touch first", "test -f first"], d, true);
    expect(checks.map((c) => [c.ok, c.secondRun ?? false])).toEqual([
      [true, false],
      [true, false],
    ]);
  });

  it("runs a failed check once more alone, and says so", async () => {
    const d = mkdtempSync(join(tmpdir(), "gate-"));
    const checks = await runChecks(["test -f seen || { touch seen; exit 1; }", "false", "true"], d);
    expect(checks.map((c) => [c.ok, c.secondRun ?? false])).toEqual([
      [true, true],
      [false, false],
      [true, false],
    ]);
    expect(renderGate({ task: "1", commit: "a", pass: false, checks, watch: [] })).toContain("second run");
  });
});
