import { describe, expect, it } from "vitest";
import { ciState } from "../jobs/gate.js";
import { closingIssues, mergeArgs, toOpenPull, toPullRequest, type RestPull } from "./rest.js";

const pull = (over: Partial<RestPull> = {}): RestPull => ({
  number: 9,
  title: "fix: a thing",
  body: "Closes #7",
  state: "open",
  draft: false,
  merged: false,
  mergeable: true,
  head: { ref: "7-thing", sha: "abc123", repo: { full_name: "o/r" } },
  base: { ref: "main", repo: { full_name: "o/r" } },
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

describe("mergeArgs", () => {
  it("merges only the commit that was checked", () => {
    const args = mergeArgs("o/r", pull(), false);
    expect(args.slice(0, 3)).toEqual(["-X", "PUT", "repos/o/r/pulls/9/merge"]);
    expect(args).toContain("sha=abc123");
    expect(args.join(" ")).not.toContain("commit_message");
  });

  it("keeps Claude's commit trailers out of the message in a cloud session", () => {
    const args = mergeArgs("o/r", pull(), true);
    expect(args).toContain("commit_title=fix: a thing (#9)");
    expect(args).toContain("commit_message=");
  });
});
