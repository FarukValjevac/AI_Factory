import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { setEventClasses } from "../decisions/policy.js";
import { ciState } from "../jobs/gate.js";
import {
  closingIssues,
  mergeArgs,
  protectionBlocker,
  toOpenPull,
  toPullRequest,
  type RestPull,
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
    ["<!-- not closed: Closes #11", []],
    ["`Closes #11` and\n```\nCloses #13\n```\nCloses #12", [12]],
    ["Closes #12, closes #12", [12]],
    [null, []],
  ])("%s", (body, issues) => {
    expect(closingIssues(body, "o/r")).toEqual(issues);
  });
});

it("reads an open pull request for the queue", () => {
  expect(toOpenPull(pull({ draft: true }), "o/r", "main")).toEqual({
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
  const intoJob = pull({ base: { ref: "7-job", repo: { full_name: "o/r" } } });
  expect(toOpenPull(intoJob, "o/r", "main").closingIssuesReferences).toEqual([]);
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

describe("mergeArgs", () => {
  it("merges only the commit that was checked", () => {
    const args = mergeArgs("o/r", pull());
    expect(args.slice(0, 3)).toEqual(["-X", "PUT", "repos/o/r/pulls/9/merge"]);
    expect(args).toContain("sha=abc123");
    expect(args.join(" ")).not.toContain("commit_message");
  });

  it("keeps the footers that count out of a cloud session's commits, not the session's own", () => {
    const args = mergeArgs("o/r", pull(), [
      "feat: a\n\nBREAKING CHANGE: b is gone\nRelease-As: 2.0.0\nCo-Authored-By: Claude <noreply@anthropic.com>",
      "fix: c\n\nCo-authored-by: Ann <ann@example.com>\nSession: https://example.com/1",
    ]);
    expect(args).toContain("commit_title=fix: a thing (#9)");
    expect(args).toContain(
      "commit_message=BREAKING CHANGE: b is gone\nRelease-As: 2.0.0\nCo-authored-by: Ann <ann@example.com>",
    );
  });
});

describe("factory merge", () => {
  // The built CLI against a stub gh: it logs each call and answers from the files below.
  const merge = (single: object) => {
    const dir = mkdtempSync(join(tmpdir(), "merge-"));
    const git = (...a: string[]) => spawnSync("git", ["-C", dir, ...a]);
    git("init", "-q", "-b", "main");
    git("remote", "add", "origin", "https://github.com/o/r.git");
    const home = join(dir, "home");
    mkdirSync(join(home, "jobs", "7"), { recursive: true });
    for (const f of ["decisions.yml", "activation.yml"]) cpSync(resolve("factory", f), join(home, f));
    setEventClasses(home, { merge_to_main: "fyi" }, "test");
    writeFileSync(join(home, "jobs", "7", "plan.md"), "| # | Depth |\n| - | - |\n| 1 | light |\n");
    const answers = {
      pull: pull(single),
      runs: [{ check_runs: [{ status: "completed", conclusion: "success" }] }, { check_runs: [] }],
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
      `  */status*) cat "${dir}/status";;`,
      `  */commits*) cat "${dir}/commits";;`,
      `  *) cat "${dir}/pull";;`,
      "esac",
    ];
    writeFileSync(join(dir, "gh"), gh.join("\n"), { mode: 0o755 });
    const r = spawnSync(
      process.execPath,
      [resolve("factory/bin/factory.mjs"), "--project", dir, "merge", "9", "--job", "7"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          FACTORY_HOME: home,
          FACTORY_HEADLESS: "",
          CLAUDE_CODE_REMOTE: "true",
        },
      },
    );
    return { status: r.status, out: r.stdout, calls: readFileSync(join(dir, "calls"), "utf8") };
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
});
