import { spawnSync } from "node:child_process";
import { existsSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { setEventClasses } from "../decisions/policy.js";
import { ciState } from "../jobs/gate.js";
import {
  closingIssues,
  mergeArgs,
  newestRuns,
  protectionBlocker,
  toOpenPull,
  toPullRequest,
  type RestCheckRun,
  type RestPull,
  type RestWorkflowRun,
} from "./rest.js";

const pull = (over: Partial<RestPull> = {}): RestPull => ({
  number: 9,
  title: "fix: a thing",
  body: "Closes #7",
  state: "open",
  draft: false,
  merged: false,
  mergeable: true,
  head: { ref: "7-thing", sha: "abc123", repo: { full_name: "o/r" } },
  base: { ref: "main", repo: { full_name: "o/r", default_branch: "main" } },
  ...over,
});

describe("closingIssues", () => {
  it.each([
    ["Closes #12", [12]],
    ["closes: #1, fixes #2\nResolved #3", [1, 2, 3]],
    ["Fixes O/R#4 and closes https://github.com/o/r/issues/5", [4, 5]],
    ["Closes other/repo#6, closes https://github.com/other/repo/issues/8", []],
    ["Part of #9, see #10", []],
    ["<!-- Closes #11 -->", []],
    ["<!-- not closed: Closes #11", []],
    ["`Closes #11` and\n```\nCloses #13\n```\nCloses #12", [12]],
    ["Closes #12, closes #12", [12]],
    [null, []],
  ])("%s", (body, issues) => {
    expect(closingIssues(body, "o/r")).toEqual(issues);
  });
});

it("reads an open pull request for the queue", () => {
  expect(toOpenPull(pull({ draft: true }), "o/r")).toEqual({
    number: 9,
    headRefName: "7-thing",
    isDraft: true,
    closingIssuesReferences: [{ number: 7 }],
  });
});

describe("toPullRequest", () => {
  it.each([
    [{}, { state: "OPEN", mergeable: "MERGEABLE", isCrossRepository: false }],
    [{ state: "closed", merged: true }, { state: "MERGED" }],
    [{ state: "closed" }, { state: "CLOSED" }],
    [{ mergeable: false }, { mergeable: "CONFLICTING" }],
    [{ mergeable: null }, { mergeable: "UNKNOWN" }],
    [{ head: { ref: "x", sha: "d", repo: null } }, { isCrossRepository: true }],
    [{ head: { ref: "x", sha: "d", repo: { full_name: "fork/r" } } }, { isCrossRepository: true }],
  ])("%o", (over, expected) => {
    expect(toPullRequest(pull(over), [], [])).toMatchObject(expected);
  });

  const ok = { name: "test", status: "completed", conclusion: "success" };
  it.each([
    ["green", [ok, { ...ok, conclusion: "skipped" }], []],
    ["pending", [ok, { status: "queued", conclusion: null }], []],
    ["red", [ok, { ...ok, conclusion: "failure" }], []],
    ["red", [ok], [{ context: "deploy", state: "error" }]],
    ["pending", [ok], [{ context: "deploy", state: "pending" }]],
    ["none", [], []],
  ])("its checks are %s", (state, runs, statuses) => {
    expect(ciState(toPullRequest(pull(), runs, statuses))).toBe(state);
  });
});

it("counts closing words only in pull requests into the default branch", () => {
  const intoJob = pull({ base: { ref: "7-job", repo: { full_name: "o/r", default_branch: "main" } } });
  expect(toOpenPull(intoJob, "o/r").closingIssuesReferences).toEqual([]);
});

it.each([
  ["blocked", /branch protection/],
  ["behind", /behind/],
  ["clean", undefined],
  ["unstable", undefined],
])("branch protection: %s", (mergeable_state, expected) => {
  const held = protectionBlocker(pull({ mergeable_state }));
  if (expected) expect(held).toMatch(expected);
  else expect(held).toBeUndefined();
});

describe("newestRuns", () => {
  const check = (id: number, suite: number, conclusion: string | null, name = "gate"): RestCheckRun => ({
    id,
    name,
    status: conclusion ? "completed" : "in_progress",
    conclusion,
    check_suite: { id: suite },
  });
  const run = (check_suite_id: number, over: Partial<RestWorkflowRun> = {}): RestWorkflowRun => ({
    check_suite_id,
    workflow_id: 5,
    event: "pull_request",
    head_branch: "7-thing",
    ...over,
  });
  const green = check(90, 9, "success", "other");
  const both = [run(1), run(2)];

  it.each<[string, string, RestCheckRun[], RestWorkflowRun[]]>([
    ["green", "a later run passed", [check(1, 1, "failure"), check(2, 2, "success")], both],
    ["red", "a later run failed", [check(1, 1, "success"), check(2, 2, "failure")], both],
    ["pending", "a later run goes on", [check(1, 1, "failure"), check(2, 2, null)], both],
    ["red", "a later run has no checks", [check(1, 1, "failure")], both],
    ["pending", "a later run has no checks, the first goes on", [check(1, 1, null)], both],
    ["red", "a later run skipped it", [check(1, 1, "failure"), check(2, 2, "skipped")], both],
    ["red", "a later run has another job", [check(1, 1, "failure"), check(2, 2, "success", "linux")], both],
    ["red", "the older run was started again", [check(3, 1, "failure"), check(2, 2, "success")], both],
    [
      "red",
      "another workflow has a check of that name",
      [check(1, 1, "failure"), check(2, 2, "success")],
      [run(1), run(2, { workflow_id: 6 })],
    ],
    [
      "red",
      "another event started it",
      [check(1, 1, "failure"), check(2, 2, "success")],
      [run(1), run(2, { event: "push" })],
    ],
    [
      "red",
      "it was started by hand twice",
      [check(1, 1, "failure"), check(2, 2, "success")],
      [run(1, { event: "workflow_dispatch" }), run(2, { event: "workflow_dispatch" })],
    ],
    ["red", "another app reports it", [check(1, 1, "failure"), check(2, 2, "success")], [run(2)]],
  ])("%s when %s", (state, _, checks, workflows) => {
    expect(ciState(toPullRequest(pull(), newestRuns([...checks, green], workflows), []))).toBe(state);
  });
});

describe("mergeArgs", () => {
  it("merges only the commit that was checked", () => {
    const args = mergeArgs("o/r", pull());
    expect(args.slice(0, 3)).toEqual(["-X", "PUT", "repos/o/r/pulls/9/merge"]);
    expect(args).toContain("sha=abc123");
    expect(args.join(" ")).not.toContain("commit_message");
  });

  it("keeps the footers that count out of a cloud session's commits, not the session's own", () => {
    const args = mergeArgs("o/r", pull(), [
      "feat: a\n\nBREAKING CHANGE: b is gone;\nuse c\nRelease-As: 2.0.0\nCo-Authored-By: Claude <noreply@anthropic.com>",
      "fix: c\n\nCo-authored-by: Claude Monet <monet@example.com>\nSession: https://example.com/1",
    ]);
    expect(args).toContain("commit_title=fix: a thing (#9)");
    expect(args).toContain(
      "commit_message=BREAKING CHANGE: b is gone;\nuse c\nRelease-As: 2.0.0\nCo-authored-by: Claude Monet <monet@example.com>",
    );
  });
});

describe("factory merge", () => {
  // The built CLI against a stub gh: it logs each call and answers from the files below.
  const checkRun = (id: number, conclusion: string) => ({
    id,
    name: "gate",
    status: "completed",
    conclusion,
    check_suite: { id },
  });
  const workflowRun = (check_suite_id: number) => ({
    check_suite_id,
    workflow_id: 5,
    event: "pull_request",
    head_branch: "7-thing",
  });
  const merge = (
    single: object,
    policy: "ask" | "fyi" = "fyi",
    extra: { args?: string[]; review?: string } = {},
  ) => {
    const dir = mkdtempSync(join(tmpdir(), "merge-"));
    const git = (...a: string[]) => spawnSync("git", ["-C", dir, ...a]);
    git("init", "-q", "-b", "main");
    git("remote", "add", "origin", "https://github.com/o/r.git");
    const home = join(dir, "home");
    mkdirSync(join(home, "jobs", "7"), { recursive: true });
    for (const f of ["decisions.yml", "activation.yml"]) cpSync(resolve("factory", f), join(home, f));
    if (policy === "fyi") setEventClasses(home, { merge_to_main: "fyi" }, "test");
    writeFileSync(join(home, "jobs", "7", "plan.md"), "| # | Depth |\n| - | - |\n| 1 | light |\n");
    if (extra.review) writeFileSync(join(home, "jobs", "7", "review-1.md"), extra.review);
    const answers = {
      pull: pull(single),
      // The check failed first and passed after the text was edited; the lists have two pages.
      runs: [{ check_runs: [checkRun(1, "failure")] }, { check_runs: [checkRun(2, "success")] }],
      workflows: [{ workflow_runs: [workflowRun(1)] }, { workflow_runs: [workflowRun(2)] }],
      status: [{ statuses: [] }],
      commits: [[{ commit: { message: "x\n\nRelease-As: 2.0.0" } }]],
    };
    for (const [name, json] of Object.entries(answers)) writeFileSync(join(dir, name), JSON.stringify(json));
    const gh = [
      "#!/bin/sh",
      `echo "$@" >> "${dir}/calls"`,
      'case "$*" in',
      `  *PUT*) echo "{}";;`,
      `  *check-runs*) cat "${dir}/runs";;`,
      `  *actions/runs*) cat "${dir}/workflows";;`,
      `  */status*) cat "${dir}/status";;`,
      `  */commits*) cat "${dir}/commits";;`,
      `  *) cat "${dir}/pull";;`,
      "esac",
    ];
    writeFileSync(join(dir, "gh"), gh.join("\n"), { mode: 0o755 });
    const r = spawnSync(
      process.execPath,
      [
        resolve("factory/bin/factory.mjs"),
        "--project",
        dir,
        "merge",
        "9",
        "--job",
        "7",
        ...(extra.args ?? []),
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          FACTORY_HOME: home,
          FACTORY_HEADLESS: "",
          CLAUDE_CODE_REMOTE: "true",
          GIT_ALLOW_PROTOCOL: "file", // the remote is not ours
        },
      },
    );
    const friction = join(home, "state", "friction.jsonl");
    return {
      status: r.status,
      out: r.stdout,
      calls: readFileSync(join(dir, "calls"), "utf8"),
      notes: existsSync(friction) ? readFileSync(friction, "utf8").match(/"kind":"\w+"/g) : [],
    };
  };

  it("merges the checked commit with REST calls only", () => {
    const r = merge({ mergeable_state: "clean" });
    expect(JSON.parse(r.out)).toEqual({ status: "merged", pr: 9 });
    expect(r.calls).toMatch(
      /PUT repos\/o\/r\/pulls\/9\/merge .*sha=abc123 .*commit_message=Release-As: 2\.0\.0/,
    );
    expect(r.calls).not.toMatch(/^(pr|issue|repo) /m);
  });

  it("refuses what branch protection blocks", () => {
    const r = merge({ mergeable_state: "blocked" });
    expect(r.status).toBe(9);
    expect(r.out).toMatch(/branch protection/);
    expect(r.calls).not.toContain("PUT");
  });

  it("notes in the home what went badly, never for a dry run", { timeout: 60_000 }, () => {
    expect(merge({ mergeable_state: "blocked" }).notes).toEqual(['"kind":"merge_refused"']);
    expect(merge({ mergeable_state: "blocked" }, "fyi", { args: ["--dry-run"] }).notes).toEqual([]);
    const review = (round: number) => `Round: ${round}\nCommit: abc123\nVerdict: approve\n`;
    expect(merge({ mergeable_state: "clean" }, "fyi", { review: review(2) }).notes).toEqual([]);
    expect(merge({ mergeable_state: "clean" }, "fyi", { review: review(3) }).notes).toEqual([
      '"kind":"review_rounds"',
    ]);
  });

  it("asks the owner for the default branch, whatever its name", () => {
    const base = { ref: "master", repo: { full_name: "o/r", default_branch: "master" } };
    const r = merge({ mergeable_state: "clean", base }, "ask");
    expect(r.status).toBe(9);
    expect(r.out).toMatch(/asks the owner first/);
    expect(r.calls).not.toContain("PUT");
  });
});
