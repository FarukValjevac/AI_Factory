import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Workflow {
  name: string;
  permissions?: Record<string, string>;
  on: Record<string, { workflows?: string[] } | null>;
  jobs: Record<
    string,
    {
      if?: string;
      concurrency?: { group: string; "cancel-in-progress": boolean };
      permissions?: Record<string, string>;
      "timeout-minutes"?: number;
      steps?: { uses?: string; run?: string; env?: Record<string, string> }[];
    }
  >;
}
const folder = ".github/workflows";
const workflow = (file: string) => parse(readFileSync(join(folder, file), "utf8")) as Workflow;
const merge = workflow("dependency-merge.yml");
const steps = merge.jobs.merge?.steps ?? [];

const SHA = "3280758d8771224514cf75a599313f7388a692ef";
const ON_MAIN = ["ci.yml", "security.yml", "release-please.yml"];
const STARTED = ON_MAIN.map((file) => `workflow run ${file} -R o/r --ref main`);
const MERGE = `api -X PUT repos/o/r/pulls/602/merge -f merge_method=squash -f sha=${SHA}`;

interface Update {
  name: string;
  from: string;
  to: string;
  type?: string;
}
/** The end of a Dependabot commit message; `extra` is one more line for each dependency. */
const trailer = (updates: Update[], extra = "") =>
  `\n\n---\nupdated-dependencies:\n${updates
    .map(
      ({ name, to, type }) =>
        `- dependency-name: ${name}\n  dependency-version: ${to}\n  dependency-type: direct:development\n` +
        (type ? `  update-type: version-update:semver-${type}\n` : "") +
        extra,
    )
    .join("")}...\n\nSigned-off-by: dependabot[bot] <support@github.com>`;
const single = (from: string, to: string, type?: string) =>
  `chore: bump eslint from ${from} to ${to}\n\nBumps [eslint](https://github.com/eslint/eslint) from ${from} to ${to}.\n` +
  `- [Commits](https://github.com/eslint/eslint/compare/v${from}...v${to})` +
  trailer([{ name: "eslint", from, to, type }]);
const together = (updates: Update[], extra = "") =>
  "chore: bump react and react-dom\n\nBumps [react](https://x.test) and [react-dom](https://x.test). " +
  "These dependencies needed to be updated together.\n" +
  updates.map(({ name, from, to }) => `\nUpdates \`${name}\` from ${from} to ${to}\n`).join("") +
  trailer(updates, extra);
const react = { name: "react", from: "19.1.0", to: "19.2.0", type: "minor" };

const run = (conclusion: string | null, status = "completed") => ({ status, conclusion });
const checkRun = (name: string, conclusion: string | null, status = "completed") => ({
  name,
  status,
  conclusion,
});

/** What GitHub answers for a green minor update; each test changes what it is about. */
const github = () => ({
  open: [
    {
      number: 602,
      user: { login: "dependabot[bot]" },
      head: { sha: SHA, repo: { full_name: "o/r" } },
    },
  ],
  pull: { commits: 1 },
  commit: {
    author: { login: "dependabot[bot]" },
    committer: { login: "web-flow" },
    commit: { message: single("8.76.0", "8.77.0", "minor"), verification: { verified: true } },
    files: [
      { filename: "package-lock.json", status: "modified" },
      { filename: "package.json", status: "modified" },
    ],
  },
  runs: { total_count: 2, workflow_runs: [run("success"), run("skipped")] },
  checks: {
    total_count: 5,
    check_runs: [
      checkRun("Quality gates", "success"),
      checkRun("Secret scan", "success"),
      checkRun("Dependency audit", "success"),
      checkRun("Agent and skill gate", "success"),
      checkRun("title-and-issue", "skipped"),
    ],
  },
  status: { total_count: 0, state: "pending" },
});
type GitHub = ReturnType<typeof github>;
type Change = (answers: GitHub) => void;

interface Failures {
  /** The answer that is an API error instead. */
  broken?: keyof GitHub;
  /** The error of each merge attempt, "" for a merge that works; the last one repeats. */
  merges?: string[];
  /** The workflow that cannot be started. */
  notStarted?: string;
}

/** Runs the workflow's script with a `gh` that answers from files; returns its exit code and the writing calls. */
function mergeRun(change: Change = () => undefined, failures: Failures = {}) {
  const answers = github();
  change(answers);
  const dir = mkdtempSync(join(tmpdir(), "dependency-merge-"));
  for (const [name, answer] of Object.entries(answers)) {
    if (name !== failures.broken) writeFileSync(join(dir, `${name}.json`), JSON.stringify(answer));
  }
  (failures.merges ?? [""]).forEach((error, i) => writeFileSync(join(dir, `merge-${i + 1}`), error));
  writeFileSync(join(dir, "calls"), "");
  writeFileSync(
    join(dir, "gh"),
    `#!/bin/bash
cd "${dir}"
answer() { cat "$1.json" 2>/dev/null || { echo "gh: Server Error (HTTP 502)" >&2; exit 1; }; }
case "$*" in
  "api repos/o/r/pulls?state=open&base=main&per_page=100") answer open ;;
  "api repos/o/r/pulls/602") answer pull ;;
  "api repos/o/r/commits/${SHA}") answer commit ;;
  "api repos/o/r/actions/runs?head_sha=${SHA}&per_page=100") answer runs ;;
  "api repos/o/r/commits/${SHA}/check-runs?per_page=100") answer checks ;;
  "api repos/o/r/commits/${SHA}/status") answer status ;;
  "api -X PUT "*)
    echo "$*" >> calls
    attempt=merge-$(grep -c "api -X PUT" calls)
    [ -e "$attempt" ] || attempt=merge-1
    [ ! -s "$attempt" ] || { echo "gh: $(cat "$attempt")" >&2; exit 1; } ;;
  "workflow run "*)
    echo "$*" >> calls
    [ "$3" != "${failures.notStarted ?? ""}" ] ;;
  *) echo "unexpected: $*" >> calls; exit 1 ;;
esac
`,
  );
  writeFileSync(join(dir, "sleep"), "#!/bin/sh\n");
  for (const command of ["gh", "sleep"]) chmodSync(join(dir, command), 0o755);
  const { status, stdout } = spawnSync("bash", ["-e", "-c", steps[0]?.run ?? "exit 1"], {
    encoding: "utf8",
    env: { PATH: `${dir}:${process.env.PATH ?? ""}`, GITHUB_REPOSITORY: "o/r", SHA },
  });
  const calls = readFileSync(join(dir, "calls"), "utf8").split("\n").filter(Boolean);
  return { status, stdout, calls };
}
const message =
  (text: string): Change =>
  (a) => {
    a.commit.commit.message = text;
  };

describe("the workflow that merges dependency updates", () => {
  it("starts after every workflow that runs on pull requests", () => {
    const names = readdirSync(folder)
      .map(workflow)
      .filter(({ on }) => "pull_request" in on)
      .map(({ name }) => name);
    expect(Object.keys(merge.on)).toEqual(["workflow_run"]);
    expect([...(merge.on.workflow_run?.workflows ?? [])].sort()).toEqual(names.sort());
  });

  it("looks only at npm updates from a branch of this repository", () => {
    expect(merge.jobs.merge?.if?.split(" && ")).toEqual([
      "github.event.workflow_run.event == 'pull_request'",
      "github.event.workflow_run.head_repository.full_name == github.repository",
      "startsWith(github.event.workflow_run.head_branch, 'dependabot/npm_and_yarn/')",
    ]);
  });

  it("queues runs per commit, so that a run of an old commit cannot replace the one of the newest", () => {
    expect(merge.jobs.merge?.concurrency).toEqual({
      group: "dependency-merge-${{ github.event.workflow_run.head_sha }}",
      "cancel-in-progress": false,
    });
  });

  it("stops after 10 minutes when a call hangs", () => {
    expect(merge.jobs.merge?.["timeout-minutes"]).toBe(10);
  });

  it("has only the permissions it needs", () => {
    expect(merge.permissions).toEqual({});
    expect(merge.jobs.merge?.permissions).toEqual({
      contents: "write",
      "pull-requests": "write",
      checks: "read",
      statuses: "read",
      actions: "write",
    });
  });

  it("runs no code of the pull request: no action, no install, no event value inside the script", () => {
    expect(steps).toHaveLength(1);
    expect(steps[0]?.uses).toBeUndefined();
    expect(steps[0]?.run).not.toMatch(/\$\{\{|\b(npm|npx|node|git) /);
    expect(steps[0]?.env?.SHA).toBe("${{ github.event.workflow_run.head_sha }}");
  });

  it.each(ON_MAIN)("%s can be started by hand, as it is after a merge", (file) => {
    expect(workflow(file).on).toHaveProperty("workflow_dispatch");
  });
});

describe("merging a dependency update", () => {
  it.each<[string, Change]>([
    ["minor update", () => undefined],
    ["patch update", message(single("17.15.0", "17.15.1", "patch"))],
    ["patch update of a 0.x package", message(single("0.4.1", "0.4.12", "patch"))],
    ["pair of small updates", message(together([react, { ...react, name: "react-dom" }]))],
    ["update with a green status", (a) => (a.status = { total_count: 1, state: "success" })],
  ])("merges the checked commit of a green %s, then starts the workflows on main", (_, change) => {
    const { status, calls } = mergeRun(change);
    expect(calls).toEqual([MERGE, ...STARTED]);
    expect(status).toBe(0);
  });

  const unclear = "not clearly a minor or patch update";
  const foreign = "did not make and sign";
  const files = "changes other files";
  const old = "not the newest commit";
  const badRun = "a workflow run that is not green";
  const badCheck = "a check that is not green";
  const badStatus = "a status that is not green";
  it.each<[string, string, Change]>([
    ["a major update", unclear, message(single("8.76.0", "9.0.0", "major"))],
    ["a major update called minor", unclear, message(single("8.76.0", "9.0.0", "minor"))],
    ["an update type of major", unclear, message(single("8.76.0", "8.77.0", "major"))],
    ["a minor update of a 0.x package", unclear, message(single("0.4.1", "0.5.0", "minor"))],
    ["a downgrade", unclear, message(single("8.77.0", "8.76.0", "minor"))],
    ["a pre-release", unclear, message(single("8.76.0", "8.77.0-beta.1", "minor"))],
    ["a version of two numbers", unclear, message(single("8.76", "8.77", "minor"))],
    ["a missing update type", unclear, message(single("8.76.0", "8.77.0"))],
    ["a message without versions", unclear, message("chore: bump eslint")],
    [
      "a major update next to a small one",
      unclear,
      message(together([react, { ...react, name: "react-dom", to: "20.0.0" }])),
    ],
    [
      "a dependency without versions next to a small update",
      unclear,
      message(
        together([react]).replace(
          "\n...",
          "\n- dependency-name: other\n  update-type: version-update:semver-minor\n...",
        ),
      ),
    ],
    ["a grouped update", unclear, message(together([react], "  dependency-group: all\n"))],
    [
      "another changed file",
      files,
      (a) => a.commit.files.push({ filename: "src/index.ts", status: "modified" }),
    ],
    [
      "a package.json in another folder",
      files,
      (a) => a.commit.files.push({ filename: "plugin/package.json", status: "modified" }),
    ],
    [
      "a file renamed to package.json",
      files,
      (a) => (a.commit.files = [{ filename: "package.json", status: "renamed" }]),
    ],
    ["a commit without files", files, (a) => (a.commit.files = [])],
    ["a second commit", "more than one commit", (a) => (a.pull.commits = 2)],
    ["a commit by someone else", foreign, (a) => (a.commit.author.login = "someone")],
    ["a commit signed by someone else", foreign, (a) => (a.commit.committer.login = "someone")],
    ["an unsigned commit", foreign, (a) => (a.commit.commit.verification.verified = false)],
    ["a pull request by someone else", old, (a) => a.open.forEach((pull) => (pull.user.login = "someone"))],
    [
      "a pull request from a fork",
      old,
      (a) => a.open.forEach((pull) => (pull.head.repo.full_name = "fork/r")),
    ],
    ["a pull request with a newer commit", old, (a) => a.open.forEach((pull) => (pull.head.sha = "abc"))],
    ["a workflow in progress", badRun, (a) => a.runs.workflow_runs.push(run(null, "in_progress"))],
    ["an invalid workflow", badRun, (a) => a.runs.workflow_runs.push(run("startup_failure"))],
    ["more workflow runs than one page", badRun, (a) => (a.runs.total_count = 101)],
    ["a running check", badCheck, (a) => a.checks.check_runs.push(checkRun("Extra", null, "in_progress"))],
    ["a failed check", badCheck, (a) => a.checks.check_runs.push(checkRun("Extra", "failure"))],
    ["a cancelled check", badCheck, (a) => a.checks.check_runs.push(checkRun("Extra", "cancelled"))],
    ["more checks than one page", badCheck, (a) => (a.checks.total_count = 101)],
    ["a pending status", badStatus, (a) => (a.status = { total_count: 1, state: "pending" })],
    ["a failed status", badStatus, (a) => (a.status = { total_count: 1, state: "failure" })],
  ])("leaves %s open", (_, reason, change) => {
    const { status, stdout, calls } = mergeRun(change);
    expect(calls).toEqual([]);
    expect(stdout).toContain(reason);
    expect(status).toBe(0);
  });

  describe.each(["Quality gates", "Secret scan", "Dependency audit", "Agent and skill gate"])(
    "the required check %s",
    (name) => {
      it.each<[string, Change]>([
        [
          "is missing",
          ({ checks }) => (checks.check_runs = checks.check_runs.filter((check) => check.name !== name)),
        ],
        [
          "was skipped",
          ({ checks }) =>
            (checks.check_runs = checks.check_runs.map((check) =>
              check.name === name ? checkRun(name, "skipped") : check,
            )),
        ],
      ])("leaves the update open when it %s", (_, change) => {
        const { calls, stdout } = mergeRun(change);
        expect(calls).toEqual([]);
        expect(stdout).toContain("misses a required check");
      });
    },
  );

  it.each<keyof GitHub>(["open", "pull", "commit", "runs", "checks", "status"])(
    "fails without a merge when GitHub does not answer for %s",
    (broken) => {
      const { status, calls } = mergeRun(undefined, { broken });
      expect(calls).toEqual([]);
      expect(status).not.toBe(0);
    },
  );

  it("leaves the update open without a second try when it has a new commit", () => {
    const { status, stdout, calls } = mergeRun(undefined, {
      merges: ["Head branch was modified. Review and try the merge again. (HTTP 409)"],
    });
    expect(calls).toEqual([MERGE]);
    expect(stdout).toContain("::notice title=Not merged::#602 has a new commit");
    expect(status).toBe(0);
  });

  it.each([
    "Repository rule violations found (HTTP 405)",
    "Squash merges are not allowed on this repository. (HTTP 405)",
    "Conflict (HTTP 409)",
    "Server Error (HTTP 500)",
  ])("fails on any other refusal of the merge: %s", (error) => {
    const { status, calls } = mergeRun(undefined, { merges: [error] });
    expect(calls).toEqual([MERGE]);
    expect(status).not.toBe(0);
  });

  it("leaves the update open without a second try when it has a conflict", () => {
    const { status, stdout, calls } = mergeRun(undefined, {
      merges: ["Pull Request has merge conflicts (HTTP 405)"],
    });
    expect(calls).toEqual([MERGE]);
    expect(stdout).toContain("::notice title=Not merged::#602 has a conflict");
    expect(status).toBe(0);
  });

  describe.each([
    "Base branch was modified. Review and try the merge again. (HTTP 405)",
    "Merge already in progress (HTTP 405)",
    "Pull Request is not mergeable (HTTP 405)",
  ])("the temporary refusal %s", (error) => {
    it("is tried again", () => {
      const { status, calls } = mergeRun(undefined, { merges: [error, ""] });
      expect(calls).toEqual([MERGE, MERGE, ...STARTED]);
      expect(status).toBe(0);
    });

    it("fails after the third try", () => {
      const { status, stdout, calls } = mergeRun(undefined, { merges: [error] });
      expect(calls).toEqual([MERGE, MERGE, MERGE]);
      expect(stdout).not.toContain("::notice");
      expect(status).not.toBe(0);
    });
  });

  it("starts the other workflows and fails when one cannot be started", () => {
    const { status, calls } = mergeRun(undefined, { notStarted: "ci.yml" });
    expect(calls).toEqual([MERGE, ...STARTED]);
    expect(status).not.toBe(0);
  });
});
