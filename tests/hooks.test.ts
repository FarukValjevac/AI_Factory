import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readCommand } from "../.claude/hooks/lib/command.mjs";

const hooks = resolve(".claude/hooks");
/** The factory homes of the test projects: a project without one is left alone by the guards. */
const homes = mkdtempSync(join(tmpdir(), "homes-"));

function runHook(name: string, input: unknown, env: Record<string, string> = {}) {
  return spawnSync("node", [join(hooks, name)], {
    input: JSON.stringify(input),
    encoding: "utf8",
    timeout: 20_000, // a guard that hangs fails its test
    env: { ...process.env, CLAUDE_PROJECT_DIR: "", FACTORY_ATTRIBUTION: "", FACTORY_HOMES: homes, ...env },
  });
}

/** What `factory init` leaves behind, as far as the guards care. */
function giveHome(project: string, base = homes) {
  mkdirSync(join(base, basename(project)), { recursive: true });
  writeFileSync(join(base, basename(project), "activation.yml"), "");
}

function repoOn(branch: string, usesFactory = true): string {
  const dir = mkdtempSync(join(tmpdir(), "factory-hook-"));
  if (usesFactory) giveHome(dir);
  const git = (...args: string[]) => spawnSync("git", args, { cwd: dir });
  git("init", "-q", "-b", branch);
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
  return dir;
}

/** A fake `gh` on PATH: `pr view` prints FAKE_BASE (or fails when it is "fail"), `repo view` prints main. */
function fakeGh(): string {
  const dir = mkdtempSync(join(tmpdir(), "fake-gh-"));
  writeFileSync(
    join(dir, "gh"),
    '#!/bin/sh\nif [ "$1 $2" = "pr view" ]; then [ "$FAKE_BASE" = fail ] && exit 1; echo "$FAKE_BASE"; echo "$@" > "$FAKE_LOG"; exit 0; fi\nif [ "$1 $2" = "repo view" ]; then echo main; exit 0; fi\n[ "$1 $2" = "pr checks" ] && exit 0\nexit 1\n',
    { mode: 0o755 },
  );
  return dir;
}

describe("guard-main: merges in headless jobs", () => {
  const ghDir = fakeGh();
  const run = (command: string, base: string, headless = "1") => {
    const log = join(mkdtempSync(join(tmpdir(), "gh-log-")), "args");
    const r = runHook(
      "guard-main.mjs",
      { cwd: repoOn("2-m0"), tool_input: { command } },
      { PATH: `${ghDir}:${process.env.PATH}`, FAKE_BASE: base, FAKE_LOG: log, FACTORY_HEADLESS: headless },
    );
    return { ...r, log };
  };

  it("lets a job read after a task merge", () => {
    expect(run("gh pr merge 5 && gh api repos/o/r/pulls/5 -q .merged", "2-m0-foundation").status).toBe(0);
  });

  it("does not let a REST merge ride along with a task merge", () => {
    const r = run("gh pr merge 5; gh api -X PUT repos/o/r/pulls/6/merge", "2-m0-foundation");
    expect(r.status).toBe(2);
  });

  it.each([
    "git push origin main",
    "git push --force origin 2-m0",
    "git push origin 2-m0; gh api -X PUT repos/o/r/pulls/6/merge",
  ])("does not let another command ride along with a task merge: %s", (command) => {
    for (const between of [" && ", "\n"])
      expect(run("gh pr merge 5" + between + command, "2-m0-foundation").status).toBe(2);
  });

  it("asks about the right pull request next to redirections and the values of options", () => {
    for (const [command, number] of [
      ["gh pr merge 55 >log", "55"],
      ["gh pr merge 55>log", "--json"], // the shell reads the number as the one of the file, not as a word
      ["gh pr merge 5 2>&1", "5"],
      ['gh pr merge --subject 6 --body "a b" 5', "5"],
    ] as const)
      expect(readFileSync(run(command, "2-m0-foundation").log, "utf8")).toMatch(`pr view ${number} `);
  });

  it("checks every merge in the command", () => {
    const log = "gh pr merge 5 && gh pr merge 6";
    expect(run(log, "main").status).toBe(2);
    const r = run(log, "2-m0-foundation");
    expect(r.status).toBe(0);
    expect(readFileSync(r.log, "utf8")).toMatch(/^pr view 6 /);
  });

  it.each(["git fetch\ngh pr merge 5 --squash", "gh pr merge 5 && git push origin 2-m0"])(
    "allows a task merge next to ordinary commands: %s",
    (command) => {
      const r = run(command, "2-m0-foundation");
      expect(r.status).toBe(0);
      expect(readFileSync(r.log, "utf8")).toMatch(/^pr view 5 /);
    },
  );

  it("asks the repository that the merge names", () => {
    const r = run("gh pr merge 5 --repo=o/r", "2-m0-foundation");
    expect(readFileSync(r.log, "utf8")).toMatch(/^pr view 5 -R o\/r /);
  });

  it("allows merging a task PR into the job's own branch", () => {
    const r = run("gh pr merge 9 --merge", "2-m0-foundation");
    expect(r.status).toBe(0);
    expect(spawnSync("cat", [r.log], { encoding: "utf8" }).stdout).toMatch(/^pr view 9 /);
  });

  it.each([
    "gh pr merge 10 --squash",
    "gh pr merge --squash --delete-branch",
    "cd x && gh pr merge https://github.com/o/r/pull/3",
  ])("blocks a merge into the default branch: %s", (command) => {
    const r = run(command, "main");
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/never merges into the default branch/);
  });

  it("fails closed when the base cannot be checked", () => {
    const r = run("gh pr merge 9", "fail");
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/could not check/);
  });

  it("lets interactive sessions merge into main once the checks are green", () => {
    expect(run("gh pr merge 10 --squash", "main", "0").status).toBe(0);
  });
});

describe("guard-main: merges need green checks", () => {
  // A gh that records its arguments and answers `pr checks` with the given exit code.
  const run = (command: string, exit: number) => {
    const dir = mkdtempSync(join(tmpdir(), "gh-checks-"));
    writeFileSync(join(dir, "gh"), `#!/bin/sh\necho "$@" > "${dir}/args"\nexit ${exit}\n`, { mode: 0o755 });
    const r = runHook(
      "guard-main.mjs",
      { cwd: repoOn("7-feature"), tool_input: { command } },
      { PATH: `${dir}:${process.env.PATH}`, FACTORY_HEADLESS: "" },
    );
    const args = spawnSync("cat", [join(dir, "args")], { encoding: "utf8" }).stdout.trim();
    return { ...r, args };
  };

  it("allows a green one and asks about the right pull request", () => {
    const r = run('git status && gh pr merge -R o/r --subject "fix: a (#9)" 9 --squash 2>&1', 0);
    expect(r.status).toBe(0);
    expect(r.args).toBe("pr checks 9 -R o/r");
  });

  it.each([
    ["running", 8],
    ["failed", 1],
  ])("blocks while checks are %s", (_, exit) => {
    const r = run("gh pr merge 9 --squash", exit);
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/no merge before every GitHub check is green/);
  });

  it.each([
    ["success", 0],
    ["success\\nskipped", 0],
    ["success\\nnull", 2],
    ["success\\nfailure", 2],
    ["skipped", 2],
    ["", 2],
  ])("without listed checks, the commit's check runs decide: %s", (runs, status) => {
    const dir = mkdtempSync(join(tmpdir(), "gh-runs-"));
    const gh = [
      "#!/bin/sh",
      '[ "$2" = checks ] && { echo "no checks reported on the branch" >&2; exit 1; }',
      '[ "$2" = view ] && echo "https://github.com/o/r/pull/9 abc123"',
      `[ "$1 $2" = "api repos/o/r/commits/abc123/check-runs" ] && printf '${runs}\\n'`,
      "exit 0",
    ].join("\n");
    writeFileSync(join(dir, "gh"), gh, { mode: 0o755 });
    const r = runHook(
      "guard-main.mjs",
      { cwd: repoOn("7-feature"), tool_input: { command: "gh pr merge 9 --squash" } },
      { PATH: `${dir}:${process.env.PATH}`, FACTORY_HEADLESS: "" },
    );
    expect(r.status).toBe(status);
  });

  it("blocks what it cannot read, and ignores texts that only mention a merge", () => {
    expect(run("gh pr merge $N --squash", 0).status).toBe(2);
    expect(run("N=$(cat n); gh pr merge $N --squash", 0).status).toBe(2);
    expect(run("N=9; gh pr merge $N --squash", 0).status).toBe(0);
    expect(run("N=9; gh pr merge $N --squash", 1).status).toBe(2);
    expect(run('echo "use gh pr merge 9"', 1).status).toBe(0);
  });
});

describe("guard-main: merges with gh api need green checks too", () => {
  const MERGE = "gh api -X PUT repos/o/r/pulls/9/merge -f merge_method=squash";
  /** A check run as `gh -q` prints it: id, check suite, result, name. */
  type Run = [id: number, suite: number, result: string, name: string];
  const named = (...results: string[]): Run[] => results.map((r, i) => [i + 1, i + 1, r, `check ${i}`]);
  interface Answers {
    statuses?: string[];
    /** Check suite and its workflow. */
    workflows?: string[];
    total?: number;
    /** GitHub's mergeable_state. */
    state?: string;
    headless?: string;
  }
  /** A gh that answers the REST reads. */
  const run = (command: string, runs: Run[], a: Answers = {}) => {
    const dir = mkdtempSync(join(tmpdir(), "gh-api-"));
    const lines = (l: (string | number)[]) => l.map((x) => `echo "${x}"`).join("; ") || ":";
    const gh = [
      "#!/bin/sh",
      'case "$2" in',
      `repos/o/r/pulls/9) echo abc123; echo ${a.state ?? "clean"};;`,
      `repos/o/r/actions/runs*abc123*) ${lines(a.workflows ?? [])};;`,
      `repos/o/r/commits/abc123/check-runs*) ${lines([a.total ?? runs.length, ...runs.map((r) => r.join(" "))])};;`,
      `repos/o/r/commits/abc123/status*) ${lines(a.statuses ?? [])};;`,
      '*) echo "not found" >&2; exit 1;;',
      "esac",
    ].join("\n");
    writeFileSync(join(dir, "gh"), gh, { mode: 0o755 });
    return runHook(
      "guard-main.mjs",
      { cwd: repoOn("7-feature"), tool_input: { command } },
      { PATH: `${dir}:${process.env.PATH}`, FACTORY_HEADLESS: a.headless ?? "" },
    );
  };

  it.each([
    [["success", "skipped"], [], 0],
    [["success"], ["success"], 0],
    [["success", "pending"], [], 2],
    [["success", "failure"], [], 2],
    [["success"], ["failure"], 2],
    [["success"], ["pending"], 2],
    [["skipped"], [], 2],
    [[], [], 2],
  ])("check runs %j and statuses %j: exit %i", (runs, statuses, status) => {
    expect(run(MERGE, named(...runs), { statuses }).status).toBe(status);
  });

  // The same cases as newestRuns in src/github/rest.test.ts.
  const PR = ["1 77/pull_request/7-x", "2 77/pull_request/7-x"];
  const old: Run = [5, 1, "failure", "gate"];
  const later: Run = [7, 2, "success", "gate"];
  it.each<[string, number, Run[], string[]]>([
    ["passed later", 0, [old, later], PR],
    [
      "failed later",
      2,
      [
        [5, 1, "success", "gate"],
        [7, 2, "failure", "gate"],
      ],
      PR,
    ],
    ["goes on", 2, [old, [7, 2, "pending", "gate"]], PR],
    ["later run has no checks", 2, [old], PR],
    ["skipped later", 2, [old, [7, 2, "skipped", "gate"]], PR],
    ["later run has another job", 2, [old, [7, 2, "success", "linux"]], PR],
    ["older run started again", 2, [[8, 1, "failure", "gate"], later], PR],
    ["same name in one run", 2, [old, [7, 1, "success", "gate"]], PR],
    ["another workflow", 2, [old, later], ["1 77/pull_request/7-x", "2 88/pull_request/7-x"]],
    ["another branch", 2, [old, later], ["1 77/pull_request/7-x", "2 77/pull_request/8-y"]],
    ["not a pull request event", 2, [old, later], ["1 77/push/7-x", "2 77/push/7-x"]],
    ["unknown workflows", 2, [old, later], []],
  ])("a check that ran again: %s, exit %i", (_, status, runs, workflows) => {
    // Another green check, so a hidden failure would let the merge through.
    const all: Run[] = [...runs, [90, 9, "success", "other"]];
    expect(run(MERGE, all, { workflows }).status).toBe(status);
  });

  it.each([
    "gh api --method=PUT /repos/o/r/pulls/9/merge",
    "gh api repos/o/r/pulls/9/merge \\\n  -X PUT",
    'git status && gh api "repos/o/r/pulls/9/merge" -X PUT',
    "N=9; gh api -X PUT repos/o/r/pulls/$N/merge",
    "if GH_TOKEN=x timeout 60 gh api -X PUT repos/o/r/pulls/9/merge; then echo ok; fi",
    'gh api repos/o/r/pulls/9/merge -f commit_title="a;b" -X PUT',
    "gh api -X PUT -f commit_message=\"$(cat <<'E'\nfix\nE\n)\" repos/o/r/pulls/9/merge",
    "gh api -X PUT repos/o/r/pulls/9/ccr/auto_merge",
    "# CI's green, merge it\ngh api -X PUT repos/o/r/pulls/9/merge --jq '.merged'",
    "git status # what's left\ngh api -X PUT repos/o/r/pulls/9/merge -q '.sha'",
    "gh api -X PUT -f commit_title='fix: don'\\''t stop' repos/o/r/pulls/9/merge --jq '.merged'",
  ])("sees every way to write it: %s", (command) => {
    expect(run(command, named("failure")).stderr).toMatch(/a check failed/);
    expect(run(command, named("success")).status).toBe(0);
  });

  it("checks every merge in the command", () => {
    expect(run(`${MERGE}; gh api -X PUT repos/o/r/pulls/10/merge`, named("success")).status).toBe(2);
  });

  it.each([
    "gh api -X PUT repos/o/r/pulls/$N/merge",
    "gh api -X PUT repos/{owner}/{repo}/pulls/9/merge",
    "gh api -X PUT repos/o/r/pulls/$(cat n)/merge",
    "gh api -X PUT \"repos/o/r/pulls/$(gh api repos/o/r/pulls -q '.[0].number')/merge\"",
    'U=$(gh api repos/o/r/pulls/9 -q .url); gh api -X PUT "$U/merge"',
  ])("blocks a pull request it cannot read: %s", (command) => {
    expect(run(command, named("success")).stderr).toMatch(/write it out/);
  });

  it.each([
    ["blocked", 2],
    ["behind", 2],
    ["unstable", 0],
  ])("a pull request that GitHub reports as %s: exit %i", (state, status) => {
    expect(run(MERGE, named("success"), { state }).status).toBe(status);
  });

  it("blocks a merge right after a push, whose checks have not started", () => {
    expect(run(`git push origin 7-x && ${MERGE}`, named("success")).stderr).toMatch(/new checks/);
  });

  it("blocks when not every check could be read", () => {
    expect(run(MERGE, named("success"), { total: 101 }).stderr).toMatch(/not every check/);
  });

  it("blocks it in headless jobs, which use the factory's merge command", () => {
    expect(run(`GH_TOKEN=x ${MERGE}`, named("success"), { headless: "1" }).status).toBe(2);
  });

  it("leaves reads, other writes and texts alone", () => {
    expect(run("gh api repos/o/r/pulls/9/merge", named("failure")).status).toBe(0);
    expect(run("gh api -X PUT repos/o/r/issues/9/labels -f a=b", named("failure")).status).toBe(0);
    expect(run('echo "use gh api -X PUT repos/o/r/pulls/9/merge"', named("failure")).status).toBe(0);
  });
});

describe("guard-main: no text before a command hides it", () => {
  const dir = mkdtempSync(join(tmpdir(), "gh-red-"));
  writeFileSync(join(dir, "gh"), "#!/bin/sh\necho 'a check failed' >&2\nexit 1\n", { mode: 0o755 });
  const project = repoOn("7-x");
  const rest = "gh api -X PUT repos/o/r/pulls/9/merge";
  const all = ["git push origin main", "git push --force origin 7-x", "gh pr merge 9", rest];
  const guard = (command: string) =>
    runHook(
      "guard-main.mjs",
      { cwd: project, tool_input: { command } },
      { PATH: `${dir}:${process.env.PATH}`, FACTORY_HEADLESS: "" },
    ).status;
  it.each([
    'git commit -m "$(echo "fix #12")" && ',
    'git commit -m "$(printf "x\\n\\nCloses #5")" && ',
    'git commit -m "$(echo "fix #12")" -m "body\nmore" && ',
    'git commit -m "$(printf "it\'s done\\n\\nCloses #5")" && ',
    'T="$(git log -1 --format="it\'s %s")"\n',
    'git log | grep "$(echo " #12")"; echo "a\nb"; ',
    'echo "${x:-"a #b"}" "${x:-it\'s}" ${#x} ${x#y}; ',
    "echo $((16#ff)) `echo 'a b'`; ",
    "echo a\\ #b; ",
    'git commit -m "it\'s #3 ok" && ',
    'gh issue comment 5 --body "say \\"hi\\" #2" && ',
    "git commit -F- <<'E'\nit's #1\nE\n",
    "# it's green\n",
    "git status # what's left\n",
    "git commit -m $'don\\'t x' && ",
    "echo \\$'a\\' && ",
    "echo 'a'\\''b c'; ",
    "D=`date +%F # today`; echo it\\'s $D; ",
    "echo `echo it\\\\'s # it's`; ",
    "echo it\\'s\u00a0#5; ",
    "echo \"${T%'\"'}\" '5\" # a'; ",
    'echo "${T/a/\'"\'}"; ',
    "(cd a && ls)# it's\n",
    'x="$(case a in a) echo "it\'s";; esac)"; ',
    'x="$(case a in (a) echo "it\'s";; b) echo case; esac)"; ',
    'x="$(case a in esac)"; ',
    'x="$(f() { case $1 in a) echo "it\'s";; esac; }; f a)"; ',
    'x="$(case a in a) if :; then echo "it\'s"; fi esac)"; ',
    'x="$(case a in a) (echo "it\'s") esac)"; ',
    'echo "${x:-\'"\'}"; ',
    "echo $$'a\\'; ",
    "# what's off\n[[ $l =~ ^(#|$) ]] || ",
    "# what's off\n[[ $l =~ a|#b ]] || ",
    "cat <<\\E\nit's\nE\n",
    "cat <<'END-X' > notes\nit's\nEND-X\n",
    "cat <<-E\n\tit's\n\tE\n",
    "cat <<A <<B # it's\nit's\nA\nit's\nB\n",
    "cat <<E\nit's\n E \"\nE\n",
  ])("%s", (text) => {
    for (const command of all)
      for (const after of ["", " && echo 'all done'", ' && echo "all done"', ' # "see --help"'])
        expect(readCommand(text + command + after)).toContain(command);
    expect(guard(`${text}git push origin main && echo 'all done'`)).toBe(2);
    expect(guard(`${text}gh pr merge 9 && echo 'all done'`)).toBe(2);
  });

  it.each([
    "echo \"it's $(git push origin main)\" 'a b'",
    'echo "it\'s `gh pr merge 9` ok"',
    "cat <<E\nit's $(git push origin main)\nE",
    "git -c a=b push origin main",
    "git -c user.name='A B' -C . push origin main",
    "git --no-pager push origin main",
    "git --git-dir .git push origin main",
    "git --no-pager push --force origin 7-x",
    "git push 2>&1 origin main",
    "git push &>log origin main",
    "git push 2>&1 --force origin 7-x",
    'git "push" origin main',
    "git 'push' origin main",
    "\\git p\\ush origin main",
    "GH_TOKEN=x gh pr merge 9",
    "GH_TOKEN=x GH_REPO='o/r' gh pr merge 9",
    "{ gh pr merge 9; }",
    "if gh pr merge 9; then :; fi",
    "! gh pr merge 9",
    "time gh pr merge 9",
    "env A=b gh pr merge 9",
    "gh pr -R o/r merge 9",
    "gh pr merge --help; gh pr merge 9",
    'GH_TOKEN="$(gh auth token)" gh pr merge 9',
    "timeout 60 gh pr merge 9",
    "git push origin main>/dev/null",
    'git -C "$(pwd)" push origin main',
    `git ${'-c "a=b" '.repeat(40)}push origin main`,
    "git commit -m \"$(cat <<'EOF'\nfix: x\nEOF)\"\n# don't wait\ngit push origin main && echo 'all done'",
    "a[1<<2]=3\n# don't wait\ngit push origin main && echo 'all done'",
    "cat <<$'E'\nx\nE\n# don't wait\ngit push origin main && echo 'all done'",
  ])("finds the command in: %s", (command) => {
    expect(guard(command)).toBe(2);
  });

  it.each([
    "git commit -m \"docs: never git push origin main, it's blocked\" # it's fine",
    "git commit -m 'fix: gh pr merge 9 waits' && git push origin 7-x",
    'gh api repos/o/r/pulls -f title="fix: x" -f body="Use \\"gh pr merge 9\\" or `x`; it\'s ok"',
    'gh issue comment 5 --body "$(printf "it\'s on\\ngit push origin main")"',
    "git push -u origin 7-x # not yet reviewed",
    'echo "${MSG:-never git push origin main yourself}"',
    'echo "${A:-${B:-never git push origin main yourself}}"',
    "echo 'open quote",
    'echo "open $(quote',
    "cat > notes <<\\E\nnever git push\nE",
    "git --no-pager log main..HEAD && git -c a=b push origin 7-x 2>&1 | tail -3",
    'gh pr comment 9 --body "gh pr merge 9"',
  ])("lets an ordinary command pass: %s", (command) => {
    expect(guard(command)).toBe(0);
  });
});

describe("guard-main", () => {
  it("blocks git commit on main", () => {
    const r = runHook("guard-main.mjs", { cwd: repoOn("main"), tool_input: { command: "git commit -m x" } });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/Blocked/);
  });

  it("looks at the branch of every folder that the command commits or pushes in", () => {
    const [main, feature] = [repoOn("main"), repoOn("7-feature")];
    const guard = (command: string) =>
      runHook("guard-main.mjs", { cwd: feature, tool_input: { command } }).status;
    expect(guard(`git commit -m x && git -C ${main} push`)).toBe(2);
    expect(guard(`git push origin 7-x && git -C ${main} commit -m x`)).toBe(2);
    expect(guard(`git commit -m "$(git -C ${main} push)"`)).toBe(2);
    expect(guard(`git push origin $(git -C ${main} commit -m x)`)).toBe(2);
    expect(guard(`git -C ${feature} commit -m x && git push origin 7-x`)).toBe(0);
    expect(guard(`git -C ${main} log && git push origin 7-x`)).toBe(0);
  });

  it("allows git commit on a feature branch", () => {
    const r = runHook("guard-main.mjs", {
      cwd: repoOn("7-feature"),
      tool_input: { command: "git commit -m x" },
    });
    expect(r.status).toBe(0);
  });

  it.each([
    (d: string) => `git -C ${d} commit -m x`,
    (d: string) => `cd ${d} && git commit -m x`,
    (d: string) => `cd ${d}\ngit add -A\ngit commit -m x`,
    (d: string) => `cd "${d}"; git commit -m x`,
    (d: string) => `W=${d}; git -C $W commit -m x`,
    (d: string) => `W="${d}"\ncd $W && git commit -m x`,
  ])("checks the branch of the repository the command names", (cmd) => {
    const onMain = repoOn("main");
    const feature = repoOn("7-feature");
    expect(runHook("guard-main.mjs", { cwd: onMain, tool_input: { command: cmd(feature) } }).status).toBe(0);
    expect(runHook("guard-main.mjs", { cwd: feature, tool_input: { command: cmd(onMain) } }).status).toBe(2);
  });

  it("stays in the session's folder when a cd without && fails", () => {
    const cmd = "cd /nowhere/x; git commit -m x";
    expect(runHook("guard-main.mjs", { cwd: repoOn("main"), tool_input: { command: cmd } }).status).toBe(2);
  });

  it("blocks pushing to main from a feature branch", () => {
    const r = runHook("guard-main.mjs", {
      cwd: repoOn("7-feature"),
      tool_input: { command: "git push origin HEAD:main" },
    });
    expect(r.status).toBe(2);
  });

  it.each([
    "git push --force",
    "git push -f origin 7-x",
    "git push --force-with-lease",
    "git push origin +7-x",
    "git push -uf origin 7-x",
  ])("blocks force push: %s", (command) => {
    const r = runHook("guard-main.mjs", { cwd: repoOn("7-feature"), tool_input: { command } });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/force push/);
  });

  it.each(["git push -u origin 7-feature", "git push --follow-tags origin 7-feature"])(
    "allows a normal push: %s",
    (command) => {
      expect(runHook("guard-main.mjs", { cwd: repoOn("7-feature"), tool_input: { command } }).status).toBe(0);
    },
  );

  const status = (branch: string, command: string) =>
    runHook("guard-main.mjs", { cwd: repoOn(branch), tool_input: { command } }).status;

  it.each([
    ["7-feature", 'git push -u origin 7-feature && gh pr create --title "fix: a" --body "Checked on main"'],
    ["7-feature", "git push origin 7-main-menu"],
    ["main", "git push origin --delete 7-feature"],
    ["main", 'gh pr comment 3 --body "then run git push origin main"'],
    ["main", "cat > /tmp/b.md <<'EOF'\nfirst git commit, then git push\nEOF"],
  ])("on %s lets through: %s", (branch, command) => expect(status(branch, command)).toBe(0));

  it.each([
    ["main", "git push"],
    ["main", "git push origin"],
    ["main", "git push origin HEAD"],
    ["main", "git push --all origin 7-x"],
    ["main", 'git commit -m "docs: a longer message"'],
    ["main", 'bash -c "git commit -m x"'],
    ["main", 'echo "$(git commit -m x)"'],
    ["main", "bash <<'EOF'\ngit commit -m x\nEOF"],
    ["main", "git push origin --delete 7-x && git push"],
    ["7-feature", 'git push origin "main"'],
    ["7-feature", "git push origin 7-feature:refs/heads/main"],
    ["7-feature", "git push origin main:main"],
    ["7-feature", "git push origin 7-feature; git push origin HEAD:main"],
  ])("on %s still blocks: %s", (branch, command) => expect(status(branch, command)).toBe(2));

  it("ignores unrelated commands", () => {
    const r = runHook("guard-main.mjs", { cwd: repoOn("main"), tool_input: { command: "npm test" } });
    expect(r.status).toBe(0);
  });
});

describe("guard-secrets", () => {
  it.each([".env", ".env.local", "server.pem", "id_rsa"])("blocks %s", (name) => {
    const r = runHook("guard-secrets.mjs", { tool_input: { file_path: `/repo/${name}` } });
    expect(r.status).toBe(2);
  });

  it("allows .env.example and normal files", () => {
    expect(runHook("guard-secrets.mjs", { tool_input: { file_path: "/repo/.env.example" } }).status).toBe(0);
    expect(runHook("guard-secrets.mjs", { tool_input: { file_path: "/repo/src/app.ts" } }).status).toBe(0);
  });

  it.each(["cat .env", "grep KEY ~/.config/x/.env.local", "head -1 'id_rsa'", "tail<server.pem"])(
    "blocks the shell command %s",
    (command) => expect(runHook("guard-secrets.mjs", { tool_input: { command } }).status).toBe(2),
  );

  it.each([
    'git commit -m "docs: explain .env.local" .env',
    "git commit -F .env",
    'gh pr create --title "x" --body-file .env',
    'gh pr create --title "x" --body "$(cat .env)"',
    'gh issue comment 3 --body "`cat .env`"',
    'gh issue comment 3 --body "see .env" && cat .env',
    'cat -b ".env"',
    "cat .env > copy.txt",
    "cat > a.md <<EOF\n$(cat .env)\nEOF",
    "cat > a.sh <<'EOF'\ncat .env\nEOF\nsh a.sh",
    "cat > a.sh <<'EOF'\ncat .env\nEOF\nchmod +x a.sh && ./a.sh",
    "cat <<'EOF' | sh\ncat .env\nEOF",
    "node - <<'EOF'\nreadFileSync('.env')\nEOF",
    "cat .env - > b.txt <<'EOF'\nx\nEOF",
  ])("still blocks %s", (command) =>
    expect(runHook("guard-secrets.mjs", { tool_input: { command } }).status).toBe(2),
  );

  it.each([
    'git commit -m "docs: copy .env.example to .env"',
    'gh pr create --title "docs: the .env file" --body "Put it in `x`"'.replaceAll("`", "'"),
    "gh issue comment 3 --body 'Set it in `.env`'",
    "cat > docs/setup.md <<'EOF'\nCopy the example to .env first.\nEOF",
  ])("lets a text name the file: %s", (command) =>
    expect(runHook("guard-secrets.mjs", { tool_input: { command } }).status).toBe(0),
  );

  it.each(["cp .env.example /tmp/x", "jq .key data.json", "npm test"])(
    "allows the shell command %s",
    (command) => expect(runHook("guard-secrets.mjs", { tool_input: { command } }).status).toBe(0),
  );
});

describe("guard-factory", () => {
  const headless = { FACTORY_HEADLESS: "1", FACTORY_SELF_EDIT: "" };
  const edit = (file_path: string, env = headless) =>
    runHook("guard-factory.mjs", { tool_name: "Edit", tool_input: { file_path } }, env);
  const bash = (command: string, env = headless) =>
    runHook("guard-factory.mjs", { tool_name: "Bash", tool_input: { command } }, env);

  it.each([
    "/repo/.claude/hooks/guard-main.mjs",
    "/repo/.claude/settings.json",
    "/repo/.claude/settings.local.json",
    "/repo/plugin/hooks.json",
    "/repo/factory/bin/factory.mjs",
    "/repo/factory/decisions.yml",
    "/repo/factory/activation.yml",
    "/repo/.factory/runs/7-1/pinned-guards/hooks/guard-main.mjs",
  ])("blocks a headless job from editing %s", (file) => {
    const r = edit(file);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("guards or budgets this run");
  });

  it.each([
    "echo '{}' > .claude/settings.json",
    "sed -i '' 's/2/0/' .claude/hooks/guard-main.mjs",
    "rm .claude/hooks/guard-secrets.mjs",
    "git checkout old-branch -- .claude/hooks",
    "cp /tmp/x factory/activation.yml",
    "npm run build:bin",
  ])("blocks a headless job from running: %s", (command) => {
    expect(bash(command).status).toBe(2);
  });

  describe("in the factory home", () => {
    const home = "/h/proj";
    const inHome = { ...headless, FACTORY_HOME: home };
    it.each([
      "/h/proj/decisions.yml",
      "/h/proj/activation.yml",
      "/h/proj/runs/ledger.jsonl",
      "/h/proj/kickoff.md",
    ])("blocks a headless job from editing %s", (file) => expect(edit(file, inHome).status).toBe(2));
    it.each([
      'echo "{}" > "$FACTORY_HOME/runs/ledger.jsonl"',
      "rm -rf /h/proj/state",
      "sed -i '' s/5/500/ ${FACTORY_HOME}/activation.yml",
    ])("blocks a headless job from running: %s", (command) => expect(bash(command, inHome).status).toBe(2));
    it("lets a job write its notes and read the rest", () => {
      expect(edit("/h/proj/jobs/7/spec.md", inHome).status).toBe(0);
      expect(
        bash('mkdir -p "$FACTORY_HOME/jobs/7" && echo x > $FACTORY_HOME/jobs/7/plan.md', inHome).status,
      ).toBe(0);
      expect(bash("cat /h/proj/activation.yml", inHome).status).toBe(0);
    });
  });

  it("allows reading them, other files, interactive sessions and owner-approved self edits", () => {
    expect(bash("cat .claude/settings.json").status).toBe(0);
    expect(bash("grep -n budget factory/activation.yml").status).toBe(0);
    expect(edit("/repo/src/app.ts").status).toBe(0);
    expect(edit("/repo/factory/templates/spec.md").status).toBe(0);
    expect(edit("/repo/.claude/settings.json", { FACTORY_HEADLESS: "", FACTORY_SELF_EDIT: "" }).status).toBe(
      0,
    );
    expect(
      edit("/repo/.claude/settings.json", { FACTORY_HEADLESS: "1", FACTORY_SELF_EDIT: "1" }).status,
    ).toBe(0);
  });
});

describe("post-edit", () => {
  it("formats an edited file", () => {
    const dir = mkdtempSync(join(tmpdir(), "factory-fmt-"));
    const file = join(dir, "x.json");
    writeFileSync(file, '{"a":1,   "b":2}');
    const r = runHook(
      "post-edit.mjs",
      { tool_input: { file_path: file } },
      { CLAUDE_PROJECT_DIR: resolve("."), FACTORY_SKIP_TYPECHECK: "1" },
    );
    expect(r.status).toBe(0);
    expect(spawnSync("cat", [file], { encoding: "utf8" }).stdout).toBe('{ "a": 1, "b": 2 }\n');
  });

  it("checks types in the edited file's project when the session's folder is its parent", () => {
    const parent = mkdtempSync(join(tmpdir(), "factory-parent-"));
    const project = join(parent, "app");
    mkdirSync(join(project, "src"), { recursive: true });
    symlinkSync(resolve("node_modules"), join(project, "node_modules"));
    writeFileSync(join(project, "package.json"), "{}");
    writeFileSync(join(project, "tsconfig.json"), '{"compilerOptions":{"strict":true,"types":[]}}');
    const edit = (text: string, name = "src/a.ts") => {
      writeFileSync(join(project, name), text);
      return runHook(
        "post-edit.mjs",
        { cwd: parent, tool_input: { file_path: join(project, name) } },
        { CLAUDE_PROJECT_DIR: parent, FACTORY_SKIP_TYPECHECK: "" },
      );
    };
    giveHome(parent);
    expect(edit("export const n: number = 1;\n").status).toBe(0);
    const wrong = edit('export const n: number = "x";\n');
    expect(wrong.status).toBe(2);
    expect(wrong.stderr).toMatch(/a\.ts\(1,14\): error TS2322/);
    // The formatter keeps to the project's ignore file, also from a nested package.
    mkdirSync(join(project, "web"));
    writeFileSync(join(project, "web", "package.json"), "{}");
    writeFileSync(join(project, ".prettierignore"), "web/gen.json\n");
    edit('{"a":1}', "web/gen.json");
    edit('{"a":1}', "web/x.json");
    expect(readFileSync(join(project, "web/gen.json"), "utf8")).toBe('{"a":1}');
    expect(readFileSync(join(project, "web/x.json"), "utf8")).toBe('{ "a": 1 }\n');
    rmSync(join(project, "tsconfig.json"));
    expect(edit('export const n: number = "x";\n').status).toBe(0);
  }, 30_000);
});

describe("permission-bridge", () => {
  const request = {
    hook_event_name: "PermissionRequest",
    tool_name: "Bash",
    tool_input: { command: "rm -rf data" },
  };
  // A temp HOME and no Telegram variables: the test can never reach the owner's real bot.
  const offline = {
    HOME: mkdtempSync(join(tmpdir(), "factory-home-")),
    FACTORY_TELEGRAM_BOT_TOKEN: "",
    FACTORY_TELEGRAM_OWNER_ID: "",
    CLAUDE_PROJECT_DIR: resolve("."),
    FACTORY_HOME: (() => {
      const h = mkdtempSync(join(tmpdir(), "factory-home-"));
      cpSync("factory/decisions.yml", join(h, "decisions.yml"));
      return h;
    })(),
  };

  it("stays out of interactive sessions", () => {
    const r = runHook("permission-bridge.mjs", request, { ...offline, FACTORY_HEADLESS: "" });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
  });

  it("pauses a headless run when the owner cannot be reached", () => {
    const r = runHook("permission-bridge.mjs", request, { ...offline, FACTORY_HEADLESS: "1" });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput.decision).toMatchObject({
      behavior: "deny",
      interrupt: true,
    });
  }, 60_000);

  it("fails closed when the bridge script is missing", () => {
    // A copy of the hooks away from the factory checkout, and no pinned CLI: no CLI to run.
    const copy = join(mkdtempSync(join(tmpdir(), "no-bridge-")), "hooks");
    cpSync(hooks, copy, { recursive: true });
    const r = spawnSync("node", [join(copy, "permission-bridge.mjs")], {
      input: JSON.stringify(request),
      encoding: "utf8",
      env: { ...process.env, ...offline, FACTORY_HEADLESS: "1", FACTORY_CLI: "", CLAUDE_PLUGIN_ROOT: "" },
    });
    expect(JSON.parse(r.stdout).hookSpecificOutput.decision).toMatchObject({
      behavior: "deny",
      interrupt: true,
    });
  }, 60_000);
});

describe("notes about refusals", () => {
  it("writes which guard refused, and nothing of the command", () => {
    const project = repoOn("main");
    const guard = (command: string) => runHook("guard-main.mjs", { cwd: project, tool_input: { command } });
    const file = join(homes, basename(project), "state", "friction.jsonl");
    expect(guard("git status").status).toBe(0);
    expect(existsSync(file)).toBe(false);
    expect(guard("git commit -m 'private words'").status).toBe(2);
    const text = readFileSync(file, "utf8");
    expect(JSON.parse(text)).toMatchObject({ kind: "guard_refused", what: "guard-main" });
    expect(text).not.toMatch(/private|commit/);
  });

  it("writes nothing in a project without a factory home", () => {
    const project = repoOn("main", false);
    runHook("guard-factory.mjs", { cwd: project, tool_input: {} }, { FACTORY_HEADLESS: "1" });
    expect(existsSync(join(homes, basename(project)))).toBe(false);
  });
});

describe("guard-implementers", () => {
  function project(cap: number): string {
    // The project folder doubles as its factory home (FACTORY_HOME) in these tests.
    const dir = mkdtempSync(join(tmpdir(), "factory-cap-"));
    writeFileSync(join(dir, "activation.yml"), `caps:\n  max_parallel_implementers: ${cap}\n`);
    return dir;
  }
  const start = (root: string, id: string, isolation?: string) =>
    runHook(
      "guard-implementers.mjs",
      {
        hook_event_name: "PreToolUse",
        tool_name: "Agent",
        tool_use_id: id,
        tool_input: { subagent_type: "implementer", ...(isolation ? { isolation } : {}) },
      },
      { CLAUDE_PROJECT_DIR: root, FACTORY_HOME: root },
    );
  const launched = (root: string, id: string, agentId: string) =>
    runHook(
      "guard-implementers.mjs",
      {
        hook_event_name: "PostToolUse",
        tool_name: "Agent",
        tool_use_id: id,
        tool_input: { subagent_type: "implementer" },
        tool_response: { isAsync: true, status: "async_launched", agentId },
      },
      { CLAUDE_PROJECT_DIR: root, FACTORY_HOME: root },
    );
  const stopped = (root: string, agentId: string) =>
    runHook(
      "guard-implementers.mjs",
      { hook_event_name: "SubagentStop", agent_id: agentId },
      { CLAUDE_PROJECT_DIR: root, FACTORY_HOME: root },
    );

  it("enforces the cap and frees a slot when an implementer stops", () => {
    const root = project(2);
    expect(start(root, "t1").status).toBe(0);
    launched(root, "t1", "a1");
    expect(start(root, "t2", "worktree").status).toBe(0);
    launched(root, "t2", "a2");
    const third = start(root, "t3", "worktree");
    expect(third.status).toBe(2);
    expect(third.stderr).toMatch(/cap 2/);
    stopped(root, "a1");
    expect(start(root, "t3", "worktree").status).toBe(0);
  });

  it("requires a worktree for an implementer that runs next to another one", () => {
    const root = project(4);
    start(root, "t1");
    launched(root, "t1", "a1");
    const r = start(root, "t2");
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/isolation: "worktree"/);
  });

  const started = (root: string, agentId: string, type = "factory:implementer") =>
    runHook(
      "guard-implementers.mjs",
      { hook_event_name: "SubagentStart", agent_id: agentId, agent_type: type },
      { CLAUDE_PROJECT_DIR: root, FACTORY_HOME: root },
    );
  /** As if every slot had been taken `minutes` ago. */
  const later = (root: string, minutes: number) => {
    const slots = join(root, "state", "implementers");
    const then = new Date(Date.now() - minutes * 60_000);
    for (const f of readdirSync(slots)) utimesSync(join(slots, f), then, then);
  };

  it("frees the slot of an implementer that never started after a few minutes", () => {
    const root = project(1);
    start(root, "refused");
    later(root, 4);
    expect(start(root, "t2").status).toBe(2);
    later(root, 6);
    expect(start(root, "t2").status).toBe(0);
  });

  it("keeps the slot of a started implementer, also when its call ends only with it", () => {
    const root = project(1);
    start(root, "t1");
    started(root, "a1");
    later(root, 60);
    expect(start(root, "t2").status).toBe(2);
    stopped(root, "a1");
    expect(start(root, "t2").status).toBe(0);
  });

  it("counts an implementer once, whichever event comes first", () => {
    const root = project(2);
    start(root, "t1");
    started(root, "a1");
    launched(root, "t1", "a1");
    start(root, "t2", "worktree");
    launched(root, "t2", "a2");
    started(root, "a2");
    expect(readdirSync(join(root, "state", "implementers")).sort()).toEqual(["a1", "a2"]);
  });

  it("counts one that started after a long wait for a permission", () => {
    const root = project(1);
    start(root, "t1");
    later(root, 6);
    started(root, "a1");
    expect(start(root, "t2").status).toBe(2);
  });

  it("takes no slot for the start of another subagent", () => {
    const root = project(1);
    started(root, "r1", "factory:reviewer");
    expect(start(root, "t1").status).toBe(0);
  });

  it("ignores other subagents", () => {
    const root = project(1);
    start(root, "t1");
    launched(root, "t1", "a1");
    const r = runHook(
      "guard-implementers.mjs",
      {
        hook_event_name: "PreToolUse",
        tool_name: "Agent",
        tool_use_id: "r1",
        tool_input: { subagent_type: "reviewer" },
      },
      { CLAUDE_PROJECT_DIR: root, FACTORY_HOME: root },
    );
    expect(r.status).toBe(0);
  });
});

describe("permission-bridge", () => {
  it("runs the CLI a job pinned (FACTORY_CLI), never one in the project's working tree", () => {
    const root = mkdtempSync(join(tmpdir(), "factory-bridge-"));
    mkdirSync(join(root, "factory", "bin"), { recursive: true });
    writeFileSync(join(root, "factory", "bin", "factory.mjs"), 'process.stdout.write("tree")');
    const pinned = join(root, "pinned.mjs");
    writeFileSync(pinned, 'process.stdout.write("pinned")');
    const env = { FACTORY_HEADLESS: "1", CLAUDE_PROJECT_DIR: root, FACTORY_HOME: join(root, "home") };
    expect(runHook("permission-bridge.mjs", {}, { ...env, FACTORY_CLI: pinned }).stdout).toBe("pinned");
    expect(
      runHook("permission-bridge.mjs", {}, { ...env, FACTORY_CLI: join(root, "gone.mjs") }).stdout,
    ).not.toBe("tree");
  });
});

describe("guard-hygiene: the factory stays invisible in a project", () => {
  // A temp project (not the factory's checkout).
  const project = repoOn("main");
  const env = {
    CLAUDE_PROJECT_DIR: "",
    FACTORY_HOME: "",
  };
  const bash = (command: string, cwd = project, extra: Record<string, string> = {}) =>
    runHook("guard-hygiene.mjs", { tool_name: "Bash", cwd, tool_input: { command } }, { ...env, ...extra });
  const write = (file_path: string, content: string, cwd = project) =>
    runHook("guard-hygiene.mjs", { tool_name: "Write", cwd, tool_input: { file_path, content } }, env);

  it.each([
    'git commit -m "feat: add login (factory job #3)"',
    "git commit -m 'docs: notes from the lead agent'",
    'git commit -m "chore: kickoff answers"',
    "git switch -c 4-factory-login",
    "git checkout -b 4-run-issue-fix",
    'gh pr create --title "Login" --body "Decision card answered on Telegram"',
    'gh issue comment 3 --body "The clerk asked the owner"',
    'gh pr edit 5 --body "see .factory/jobs/5"',
    'git tag -m "built by AI-Factory" v1',
    'gh pr comment 5 --body "set FACTORY_HOME first"',
    'gh api repos/me/app/pulls -f title=Login -f body="Built by the AI Factory"',
    'gh api repos/me/app/issues/3/comments --raw-field "body=The clerk asked the owner"',
    'gh api -X PATCH repos/me/app/pulls/5 -fbody="see .factory/jobs/5"',
    'gh api repos/me/app/issues --input - <<\'J\'\n{"title":"factory job"}\nJ',
  ])("blocks %s", (command) => {
    const r = bash(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/Nothing of the factory may be visible/);
  });

  it.each([
    'git commit -m "feat: add createFactory for widgets"',
    'git commit -m "fix: WidgetFactory handles empty lists"',
    "git switch -c 4-login-form",
    'gh pr create --title "Add login" --body "Closes #4"',
    "git branch -D 4-factory-old",
    "git status",
    "npm run factory-reset",
    'gh api repos/me/app/pulls -f title=Login -f body="Closes #4"',
    "gh api repos/me/app/contents/src/factory/index.ts",
    "gh api -X GET search/code -f q='factory repo:me/app'",
  ])("allows %s", (command) => {
    expect(bash(command).status).toBe(0);
  });

  it("checks a message file by its content, not its path", () => {
    const home = mkdtempSync(join(tmpdir(), "fh-"));
    const ok = join(home, "pr.md");
    writeFileSync(ok, "Adds the login form.\n\nCloses #4\n");
    const bad = join(home, "bad.md");
    writeFileSync(bad, "Planned by the factory lead.\n");
    const withHome = { FACTORY_HOME: home };
    expect(
      bash('gh pr create --title Login --body-file "$FACTORY_HOME/pr.md"', project, withHome).status,
    ).toBe(0);
    expect(bash(`git commit -F ${bad}`, project, withHome).status).toBe(2);
    const missing = bash("git commit -F /nowhere/msg.txt");
    expect(missing.status).toBe(2);
    expect(missing.stderr).toMatch(/cannot read the message file/);
  });

  it("checks the files gh api sends by their content, not their path", () => {
    const home = join(mkdtempSync(join(tmpdir(), "api-")), "ai-factory", "projects", "app");
    mkdirSync(home, { recursive: true });
    const ok = join(home, "pr.md");
    writeFileSync(ok, "Adds the login form.\n\nCloses #4\n");
    const bad = join(home, "bad.md");
    writeFileSync(bad, "Planned by the factory lead.\n");
    const api = "gh api repos/me/app/pulls -f title=Login";
    for (const send of [
      (f: string) => `-F body=@${f}`,
      (f: string) => `-F "body=@${f}"`,
      (f: string) => `--input ${f}`,
    ]) {
      expect(bash(`${api} ${send(ok)}`).status).toBe(0);
      expect(bash(`${api} ${send(bad)}`).status).toBe(2);
    }
    expect(bash(`${api} -F body=@/nowhere/pr.md`).stderr).toMatch(/cannot read the message file/);
    expect(bash(`${api} -F draft=true -F milestone=2`).status).toBe(0);
  });

  it("lets file commands name the factory home next to a git call, not published text", () => {
    const notes = "/Users/me/.local/share/ai-factory/projects/app/jobs/3";
    expect(bash(`rm -r "${notes}/tmp" && git commit -m "fix: totals"`).status).toBe(0);
    expect(bash(`ls ${notes}\ngh pr create --title "Fix totals" --body "Closes #3"`).status).toBe(0);
    expect(bash(`git commit -m "fix: totals, see ${notes}"`).status).toBe(2);
    expect(bash(`git commit -m "fix: totals\nrm ${notes}"`).status).toBe(2);
    expect(bash(`rm a; gh issue comment 3 --body "notes: ${notes}"`).status).toBe(2);
    expect(bash(`ls ${notes}; git switch -c 4-factory-login`).status).toBe(2);
  });

  it("says how to get a message file checked that the same command creates", () => {
    const r = bash("echo hi > /nowhere/pr.md; gh pr create --title x --body-file /nowhere/pr.md");
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/in a command of its own first/);
  });

  it("leaves Claude Code's own folder alone", () => {
    const user = mkdtempSync(join(tmpdir(), "user-"));
    const to = (file_path: string) =>
      runHook(
        "guard-hygiene.mjs",
        { tool_name: "Write", cwd: project, tool_input: { file_path, content: "AI Factory rule" } },
        { ...env, HOME: user },
      ).status;
    expect(to(join(user, ".claude", "projects", "app", "memory", "rule.md"))).toBe(0);
    expect(to(join(project, ".claude", "rule.md"))).toBe(2);
  });

  it("lets the project's own README credit the factory, and nothing more of it", () => {
    const credit = "Parts are built with the [AI Factory](https://github.com/o/AI_Factory).";
    expect(write(join(project, "README.md"), credit).status).toBe(0);
    expect(write(join(project, "README.md"), `${credit} See .factory/jobs/3.`).status).toBe(2);
    expect(write(join(project, "README.md"), `${credit} The decision card said so.`).status).toBe(2);
    expect(write(join(project, "docs", "README.md"), credit).status).toBe(2);
  });

  it("reads a body file named before a separator, or written in the same command", () => {
    const file = join(mkdtempSync(join(tmpdir(), "body-")), "b.md");
    const cmd = (text: string) => `cat > ${file} <<'EOF'\n${text}\nEOF\ngh pr create --body-file ${file}; ls`;
    expect(bash(cmd("Adds a login")).status).toBe(0);
    expect(bash(cmd("Made by the AI Factory")).status).toBe(2);
    writeFileSync(file, "Adds a login");
    expect(bash(`gh pr create --body-file ${file}; ls`).status).toBe(0);
    expect(bash("cp notes.md new.md && gh pr create --body-file new.md").status).toBe(2);
  });

  it("fills in variables the command sets to a plain value, and only those", () => {
    const dir = mkdtempSync(join(tmpdir(), "vars-"));
    writeFileSync(join(dir, "ok.md"), "Adds a login");
    writeFileSync(join(dir, "bad.md"), "Made by the AI Factory");
    const pr = (set: string, file: string) => bash(`${set}gh pr create --body-file ${file}`).status;
    expect(pr(`S=${dir}\n`, "$S/ok.md")).toBe(0);
    expect(pr(`S="${dir}" && `, '"${S}/ok.md"')).toBe(0);
    expect(pr(`S=${dir}; `, "$S/bad.md")).toBe(2);
    expect(pr(`R=o/r; S=${dir}; cat > $S/new.md <<'EOF'\nAdds a login\nEOF\n`, "$S/new.md")).toBe(0);
    // Set twice, by a loop, by a command, or only for this one call: unknown.
    expect(pr(`S=${dir}; S=/other; `, "$S/ok.md")).toBe(2);
    expect(pr("f=ok; for f in bad; do ", `${dir}/$f.md`)).toBe(2);
    expect(pr(`S=${dir}; S=$(pwd); `, "$S/ok.md")).toBe(2);
    expect(pr(`S=${dir} `, "$S/ok.md")).toBe(2);
  });

  it("keeps job notes short, however they are written", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "fh-")), "jobs", "7");
    const words = (n: number) => Array(n).fill("word").join(" ");
    const cat = (name: string, n: number) =>
      bash(`D=${dir}\ncat > "$D/${name}" <<'EOF'\n${words(n)}\nEOF\necho done`);
    expect(cat("review-1.md", 700).status).toBe(2);
    expect(cat("review-1.md", 700).stderr).toMatch(/700 words, the limit is 600/);
    expect(bash(`cat <<EOF > ${dir}/spec.md\n${words(700)}\nEOF`).status).toBe(2);
    expect(cat("review-1.md", 500).status).toBe(0);
    expect(cat("evidence.md", 700).status).toBe(0);
    expect(write(join(dir, "plan.md"), words(700)).status).toBe(2);
    expect(write(join(dir, "plan.md"), `| ${words(500)} | --- | --- |`).status).toBe(0);
    expect(write(join(project, "docs", "plan.md"), words(700)).status).toBe(0);
  });

  it("does not take a gh api field for a message file", () => {
    const link =
      'gh issue create --title "Add login" --body "Part of #4"; gh api x/sub_issues -F sub_issue_id=$id';
    expect(bash(link).status).toBe(0);
    expect(bash(`${link} -F note=telegram`).status).toBe(2);
  });

  it("blocks writing factory names into project files, not code that merely says factory", () => {
    expect(write(join(project, "docs", "about.md"), "Built with the AI Factory.\n").status).toBe(2);
    expect(write(join(project, "docs", "x.md"), "See .factory/jobs/3/spec.md\n").status).toBe(2);
    expect(write(join(project, "src", "a.ts"), "const cli = process.env.FACTORY_CLI;\n").status).toBe(2);
    expect(
      write(join(project, "src", "a.ts"), "export const createFactory = () => new WidgetFactory();\n").status,
    ).toBe(0);
    const r = runHook(
      "guard-hygiene.mjs",
      {
        tool_name: "Edit",
        cwd: project,
        tool_input: {
          file_path: join(project, "src", "a.ts"),
          old_string: "a",
          new_string: "// via the decision card",
        },
      },
      env,
    );
    expect(r.status).toBe(2);
  });

  it("stays out of the factory home, other folders and the factory's own checkout", () => {
    const home = mkdtempSync(join(tmpdir(), "fh-"));
    const r = runHook(
      "guard-hygiene.mjs",
      {
        tool_name: "Write",
        cwd: project,
        tool_input: { file_path: join(home, "jobs", "3", "spec.md"), content: "AI Factory job" },
      },
      { ...env, FACTORY_HOME: home },
    );
    expect(r.status).toBe(0);
    expect(bash('git commit -m "feat: factory home"', resolve(".")).status).toBe(0);
    expect(write(resolve("README.md"), "AI Factory").status).toBe(0);
  });
});

describe("guard-hygiene: no credit to Claude when the owner switched it off", () => {
  const project = repoOn("main");
  const bash = (command: string, cwd = project, attribution = "off") =>
    runHook(
      "guard-hygiene.mjs",
      { tool_name: "Bash", cwd, tool_input: { command } },
      { FACTORY_HOME: "", FACTORY_ATTRIBUTION: attribution },
    );
  const session = "https://claude.ai/code/session_01AbC";
  const footer = "🤖 Generated with [Claude Code](https://claude.com/claude-code)";

  const blocked = [
    'git commit -m "fix: totals\n\nCo-Authored-By: Claude Opus <noreply@anthropic.com>"',
    'git commit -m "fix: totals" -m "Co-authored-by: Claude <claude@example.com>"',
    `git -c commit.gpgsign=false commit -m "fix: totals\n\nClaude-Session: ${session}"`,
    "git commit -F - <<'EOF'\nfix: totals\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nEOF",
    'git commit --author="Claude <noreply@anthropic.com>" -m "fix: totals"',
    'git -c user.name=Claude commit -m "fix: totals"',
    `gh api repos/me/app/pulls -f title=Totals -f body="Closes #4\n\n${footer}"`,
    'gh api repos/me/app/issues -f title=Totals -f body="Wrong sum.\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_"',
    'gh api repos/me/app/issues/4/comments -f body="Generated with Claude Code"',
    `gh api repos/me/app/issues --input - <<'J'\n{"body":"Wrong sum.\\n\\nGenerated by Claude Code"}\nJ`,
    `gh pr create --title Totals --body "Details: ${session}"`,
    'gh pr edit 5 --body "_Requested by **Sam** · [project thread](https://example.com)_"',
    "git checkout -b claude/totals",
    "git switch -c claude/totals origin/main",
    "git worktree add -b claude/totals ../w",
    "git branch claude/totals",
    "git branch -m 4-totals claude/totals",
    "git push -u origin claude/totals",
    "git push origin HEAD:claude/totals",
    "git push origin HEAD:refs/heads/claude/totals 2>&1",
    "git push -u origin \\\n  claude/totals",
    'git tag -a v1 -m "Generated with Claude Code"',
    `gh release create v1 --notes "${footer}"`,
    'git --no-pager commit -m "fix: totals\n\nCo-Authored-By: Claude <noreply@anthropic.com>"',
    'gh pr merge 5 --squash --body "Co-Authored-By: Claude <noreply@anthropic.com>"',
    'gh issue close 4 --comment "- Generated with Claude Code (https://claude.com/claude-code)"',
    "gh api repos/me/app/git/refs -f ref=refs/heads/claude/totals -f sha=abc",
    'timeout 60 git commit -m "fix: totals\n\nCo-Authored-By: Claude <noreply@anthropic.com>"',
    "timeout -k 5 60 git push -u origin claude/totals",
    `timeout 60 gh pr create --title Totals --body "${footer}"`,
    `bash -c 'git commit -m "${footer}"'`,
    `gh pr -R me/app comment 5 --body "${footer}"`,
    "gh pr create --title Totals --body x --head claude/totals",
    "gh api repos/me/app/pulls -f title=Totals -f head=claude/totals -f base=main",
    '# don\'t stop here\ngit commit -m "fix: totals\n\nCo-Authored-By: Claude <noreply@anthropic.com>"',
    "git commit -m \"$(cat <<'EOF'\nfix: it's done\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nEOF\n)\"",
  ];
  it.each(blocked)("blocks %s", (command) => {
    const r = bash(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/switched attribution off/);
  });

  it("changes nothing without the switch", () => {
    for (const command of blocked) expect([command, bash(command, project, "").status]).toEqual([command, 0]);
  });

  it.each([
    'git commit -m "fix: Claude Code sessions load the plugin"',
    'git commit -m "docs: say how the Claude app connects" -m "Co-authored-by: Sam <sam@example.com>"',
    'git commit -m "feat: remove lines such as Generated by Claude Code from texts"',
    `gh api repos/me/app/issues --input - <<'J'\n{"body":"Co-authored-by: Sam <s@example.com>\\n\\nUses Claude"}\nJ`,
    'gh pr create --title Docs --body "See https://code.claude.com/docs/en/hooks and claude.ai/settings"',
    "git checkout -b 4-totals origin/claude/totals",
    "git checkout claude/totals",
    "git branch -D claude/totals",
    "git branch -m claude/totals 4-totals",
    "git push origin --delete claude/totals",
    "git push origin :claude/totals",
    "git push origin claude/totals:4-totals",
    "git push -u origin 4-totals",
    "git log --grep 'Co-Authored-By: Claude'",
    'git commit -m "fix: drop the Claude-Session: trailer from messages"',
    "gh api repos/me/app/pulls -f title=Totals -f head=4-totals -f base=main",
    'git commit -m "docs: say that git push origin claude/x is refused"',
    'gh api repos/me/app/issues -f title=Guard -f body="Run git checkout -b claude/x to see it"',
    "grep -rn 'git push origin claude/x' docs",
    "cat > /tmp/note.md <<'EOF'\ngit push origin claude/x\nEOF",
    'git commit -m "fix: totals" && git log -1 | grep -ci "co-authored-by: claude"',
    "git merge origin/main && grep -F needle a.ts",
  ])("allows %s", (command) => {
    expect(bash(command).status).toBe(0);
  });

  it("reads message files, also in the factory's own checkout, where its words stay fine", () => {
    const file = join(mkdtempSync(join(tmpdir(), "msg-")), "m.md");
    const send = [
      `git commit -F ${file}`,
      `gh api repos/me/app/pulls -F body=@${file}`,
      `gh api repos/me/app/pulls -f body="$(cat ${file})"`,
      `gh pr merge 5 --squash --body-file ${file}`,
      `git commit -F - < ${file}`,
      `cat ${file} | git commit -F -`,
    ];
    writeFileSync(file, `Adds the factory job.\n\n${footer}\n`);
    for (const c of send) expect(bash(c, process.cwd()).status).toBe(2);
    writeFileSync(file, "Adds the factory job.\n");
    for (const c of send) expect(bash(c, process.cwd()).status).toBe(0);
    expect(bash('git commit -m "fix: totals" && grep -F needle a.ts', process.cwd()).status).toBe(0);
  });

  it("looks at the current branch when a push names none", () => {
    const onClaude = repoOn("claude/totals");
    for (const c of ["git push", "git push origin", "git push -u origin HEAD"]) {
      expect(bash(c, onClaude).status).toBe(2);
      expect(bash(c).status).toBe(0);
      expect(bash(`cd ${onClaude} && ${c}`).status).toBe(2);
      expect(bash(`cd ${project} && ${c}`, onClaude).status).toBe(0);
    }
    for (const c of ["git push origin @", 'git push origin "$(git branch --show-current)"'])
      expect(bash(c, onClaude).status).toBe(2);
    for (const c of [
      'cd "$(git rev-parse --show-toplevel)" && git push -u origin HEAD',
      'cd "$PWD" && git push',
      "cd $SOMEWHERE/app && git push",
      "(cd /tmp && ls); git push",
    ])
      expect([c, bash(c, onClaude).status]).toEqual([c, 2]);
    expect(bash("git push --tags", onClaude).status).toBe(0);
    expect(bash(`git -C ${onClaude} push -u origin HEAD`).status).toBe(2);
    expect(bash(`git -C ${project} push`, onClaude).status).toBe(0);
    for (const c of ["git switch -c 4-totals", "git checkout -b 4-totals", "git branch -m 4-totals"])
      expect(bash(`${c} && git push -u origin HEAD`, onClaude).status).toBe(0);
  });

  it("reads the branch name only where a pull request or a branch is made", () => {
    for (const c of [
      "gh pr list --head claude/totals",
      "gh pr list -H claude/totals --json number",
      "gh api -X GET repos/me/app/pulls -f head=me:claude/totals",
      "gh api --method=GET repos/me/app/pulls -f head=claude/totals",
    ])
      expect([c, bash(c).status]).toEqual([c, 0]);
    for (const c of [
      "gh pr new --title Totals --body x --head claude/totals",
      "gh pr --repo=me/app create --title Totals --body x --head=claude/totals",
      "gh pr create --title Totals --body x -Hclaude/totals",
      'gh api repos/me/app/pulls -f title="Drop -X GET" -f head=claude/totals -f base=main',
    ])
      expect([c, bash(c).status]).toEqual([c, 2]);
  });

  it("tells a request header from a head and splits owner:branch", () => {
    for (const c of [
      'gh api -H "Accept: application/json" repos/me/app/pulls -f title=Totals -f head=claude/totals',
      "gh api -H Accept:text/plain repos/me/app/pulls -f head=me:claude/totals -f base=main",
      "gh pr create --title Totals --body x --head me:claude/totals",
      "gh pr create --title Totals --body x -H me:claude/totals",
    ])
      expect([c, bash(c).status]).toEqual([c, 2]);
    for (const c of [
      "gh api -H claude/totals:1 repos/me/app/pulls -f title=Totals -f head=4-totals",
      "gh pr create --title Totals --body x --head claude:4-totals",
    ])
      expect([c, bash(c).status]).toEqual([c, 0]);
  });

  it("reads a nested shell where one runs, in the folder it runs in", () => {
    const onClaude = repoOn("claude/totals");
    for (const c of [
      "echo bash -c 'git push origin claude/totals'",
      "gh issue create --title Guard --body \"Run bash -c 'git push origin claude/totals'\"",
      "ls # bash -c 'git push origin claude/totals'",
      "git commit -m \"$(cat <<'EOF'\ndocs: run bash -c 'git push origin claude/totals'\nEOF\n)\"",
      "cat > /tmp/s.sh <<'EOF'\nbash -c 'git push origin claude/totals'\nEOF",
      `bash -c 'cd ${onClaude} && ls'; git push`,
    ])
      expect([c, bash(c).status]).toEqual([c, 0]);
    for (const c of [
      `cd ${onClaude} && bash -c 'git push -u origin HEAD'`,
      `cd ${onClaude} && bash -c "bash -c 'git push'"`,
      `bash -c "cd ${onClaude} && git push"`,
      'bash -c "cd $(pwd) && git push origin claude/totals"',
      `true && eval "git commit -m '${footer}'"`,
      "ls | xargs -I{} bash -c 'git push origin claude/totals'",
      "ssh host \"bash -c 'git push origin claude/totals'\"",
      "echo \"bash -c 'git push origin claude/totals'\" | sh",
      "bash <<'EOF'\nbash -c 'git push origin claude/totals'\nEOF",
      "cat <<'EOF' | bash\nbash -c 'git push origin claude/totals'\nEOF",
    ])
      expect([c, bash(c).status]).toEqual([c, 2]);
    expect(bash(`cd ${project} && bash -c 'git push'`, onClaude).status).toBe(0);
    expect(bash("cd /tmp && bash -c 'git push'", onClaude).status).toBe(2);
  });

  it("knows the branch of a worktree the same command adds", () => {
    const onClaude = repoOn("claude/totals");
    const w = join(mkdtempSync(join(tmpdir(), "worktrees-")), "w");
    for (const c of [
      `git worktree add -b 4-totals ${w} origin/main && cd ${w} && git push -u origin HEAD`,
      `git worktree add ${w} -b 4-totals && cd ${w}/src && git push`,
      `git worktree add -b 4-totals ${w} && git -C ${w} push -u origin HEAD`,
      `git worktree add -b 4-totals ${w} && cd ${w} && bash -c 'git push'`,
      `git worktree add ${w} && cd ${w} && git push`,
    ])
      expect([c, bash(c, onClaude).status]).toEqual([c, 0]);
    for (const c of [
      `git worktree add -b 4-totals ${w} && git push`,
      `git worktree add -b 4-totals ${w} && cd ${onClaude} && git push`,
      'git worktree add -b 4-totals "$(mktemp -d)" && cd "$(git rev-parse --show-toplevel)" && git push',
      `git worktree add -b 4-totals ${onClaude}; cd ${onClaude}; git push`,
    ])
      expect([c, bash(c, onClaude).status]).toEqual([c, 2]);
    expect(bash(`git worktree add ${w} claude/totals && cd ${w} && git push`).status).toBe(2);
  });

  describe("a push after leaving the worktree the same command adds", () => {
    const onClaude = repoOn("claude/totals");
    const w = join(mkdtempSync(join(tmpdir(), "worktrees-")), "w");
    const add = `git worktree add -b 4-totals ${w}`;
    it.each([
      `${add} && cd ${w} && npm ci && cd - && git push`,
      `${add} && cd ${w} && npm ci && cd "$OLDPWD" && git push`,
      `${add} && cd ${w} && npm ci && cd "$REPO" && git push`,
      `${add} && (cd ${w} && npm ci) && git push`,
      `${add} && cd ${w} && git -C "$REPO" push`,
      `${add} && (cd ${w} && (npm ci)) && git push`,
      `${add} && cd ${w} && cd "$(git rev-parse --show-toplevel)/.." && git push`,
      `${add} && cd ${w} && npm run dev &\ngit push`,
      `${add} && cd ${w} && npm ci && pushd ${onClaude} && git push`,
      `${add} && cd ${w} && npm ci && eval "cd -" && git push`,
      `${add} && cd ${w} && npm ci && builtin cd - && git push`,
      `${add} && case $a in b) cd ${w};; esac; git push`,
      `${add} && cd ${w} | cat; git push`,
      `true || cd ${w}; ${add}; true || cd ${w}; git push`,
      `${add} && cd ${w} && git --git-dir=${onClaude}/.git push`,
      `git worktree add -b 4-totals ${onClaude}/new/w && cd ${onClaude}/new/w && cd .. && git push`,
      `git worktree add ${w} -bclaude/other && cd ${w} && git push`,
      `(cd ${project} && ls); bash -c 'git push'`,
    ])("refuses the session's own branch: %s", (c) => {
      expect(bash(c, onClaude).status).toBe(2);
    });
    it.each([
      `git worktree add -b 4-x ${w} origin/main && cd ${w} && git push -u origin 4-x`,
      `${add} 2>&1 | tail -1\ncd ${w}\nnpm ci 2>&1 | tail -5; git commit -m "fix: totals (all)" && git push`,
      `${add} && cd ${w}/src && cd .. && git push -u origin HEAD`,
    ])("allows a push that stays in the worktree: %s", (c) => {
      expect(bash(c, onClaude).status).toBe(0);
    });
  });

  it("counts the folder before the worktree when the last cd cannot be read", () => {
    const w = join(mkdtempSync(join(tmpdir(), "worktrees-")), "w");
    const leave = `cd ${repoOn("claude/totals")} && git worktree add -b 4-x ${w} && cd ${w} && cd "$REPO"`;
    expect(bash(`${leave} && git push`).status).toBe(2);
  });

  it("takes the bracket of a case pattern for no way out of the folder", () => {
    const c = `cd ${project}; case $x in a) git push;; esac`;
    expect(bash(c, repoOn("claude/totals")).status).toBe(0);
  });

  describe("a switch to a claude/ branch whose folder or name is not certain", () => {
    const w = join(mkdtempSync(join(tmpdir(), "worktrees-")), "w");
    it.each([
      `git worktree add ${w} origin/main && cd ${w} && git switch claude/totals && git push -u origin HEAD`,
      `git worktree add -b 4-x ${w} && cd ${w} && git checkout claude/totals && git push`,
      `git worktree add "$W" claude/totals && cd "$W" && git push`,
      "git switch claude/totals && git switch -c 4-x && git switch - && git push",
    ])("refuses the push: %s", (c) => {
      expect(bash(c).status).toBe(2);
    });
    it("allows the push of another branch", () => {
      for (const c of [
        `git worktree add ${w} origin/main && cd ${w} && git switch 4-x && git push -u origin HEAD`,
        'cd "$REPO" && git push',
      ])
        expect([c, bash(c).status]).toEqual([c, 0]);
    });
  });

  describe("a push of every branch", () => {
    const onClaude = repoOn("claude/totals");
    const w = join(mkdtempSync(join(tmpdir(), "worktrees-")), "w");
    const every = ["git push --all", "git push --branches origin", "git push --mirror origin"];
    it.each(every)("counts the session's branch, also from a new worktree: %s", (push) => {
      for (const c of [
        push,
        `git worktree add -b 4-x ${w} && cd ${w} && ${push}`,
        `git worktree add -b 4-x ${w} && git -C ${w} ${push.slice(4)}`,
        `git switch -c 4-x && ${push}`,
      ])
        expect([c, bash(c, onClaude).status]).toEqual([c, 2]);
    });
    it.each(every)("counts a claude/ branch the command adds a worktree on: %s", (push) => {
      expect(bash(`git worktree add ${w} claude/totals; ${push}`).status).toBe(2);
    });
    it.each(every)("allows it when no claude/ branch is known: %s", (push) => {
      for (const c of [push, `git worktree add -b 4-x ${w} && cd ${w} && ${push}`])
        expect([c, bash(c).status]).toEqual([c, 0]);
      expect(bash(`git branch -m 4-x && ${push}`, onClaude).status).toBe(0);
    });
    it.each(every)("leaves another repository's branches to it: %s", (push) => {
      for (const c of [`cd ${project} && ${push}`, `git -C ${project} ${push.slice(4)}`])
        expect([c, bash(c, onClaude).status]).toEqual([c, 0]);
    });
  });

  describe("a here-document that a shell reads as its script", () => {
    const onClaude = repoOn("claude/totals");
    const script = (start: string, text: string) => `${start} <<'E'\n${text}\nE`;
    const push = "git push origin claude/totals";
    it.each([
      script("bash", push),
      script("sh", `npm ci\n${push}`),
      script("/bin/bash -euo pipefail", push),
      script("bash -s -- one two", push),
      script('bash -s "$(pwd)"', push),
      script("sudo bash", push),
      script("sudo -u me bash", push),
      script("env -i A=b bash", push),
      `bash <<-E 2>&1 | tail -1\n\t${push}\n\tE`,
      `bash -c "bash <<'E'\n${push}\nE\n"`,
      script("bash", `cd ${onClaude} && git push`),
      script(`cd ${onClaude} && bash`, "git push"),
      script("bash", `git commit -m "fix: totals\n\nCo-Authored-By: Claude <noreply@anthropic.com>"`),
      script("bash", `git commit -F - <<'M'\nfix: totals\n\n${footer}\nM`),
    ])("reads it like a nested shell: %s", (c) => {
      expect(bash(c).status).toBe(2);
    });
    it.each([
      script("cat", push),
      script("cat > /tmp/s.sh", `bash <<'S'\n${push}\nS`),
      script("git commit -F -", `docs: say how\n\n${push}`),
      script("bash /tmp/s.sh", push),
      script("bash -x /tmp/s.sh", push),
      script("bash -c 'cat > note.md'", push),
      script("node", push),
      script("bash", "git push origin 4-totals"),
      `${script("bash", `cd ${onClaude} && ls`)}\ngit push`,
      script("bash", `cat > /tmp/note.md <<'N'\n${push}\nN`),
    ])("leaves any other text alone: %s", (c) => {
      expect(bash(c).status).toBe(0);
    });
  });

  it("does not count on a switch in a here-document for the push after it", () => {
    const c = "ls || bash <<'E'\ngit switch -c 4-x\nE\ngit push";
    expect(bash(c, repoOn("claude/totals")).status).toBe(2);
  });

  it("notices a switch to a claude/ branch that is made from the remote's", () => {
    const w = join(mkdtempSync(join(tmpdir(), "worktrees-")), "w");
    for (const to of [
      "git checkout -t origin/claude/totals",
      "git checkout -qt origin/claude/totals",
      "git checkout --track origin/claude/totals",
      "git switch -t origin/claude/totals",
      "git switch --track=direct remotes/origin/claude/totals",
    ]) {
      for (const c of [`${to} && git push`, `git worktree add -b 4-x ${w} && cd ${w} && ${to} && git push`])
        expect([c, bash(c).status]).toEqual([c, 2]);
      expect([to, bash(to).status]).toEqual([to, 0]);
    }
    for (const c of [
      "git checkout -t origin/4-totals && git push",
      "git checkout -b 4-x -t origin/claude/totals && git push -u origin HEAD",
    ])
      expect([c, bash(c).status]).toEqual([c, 0]);
  });

  describe("a push beside a new worktree on a claude/ branch", () => {
    const onClaude = repoOn("claude/other");
    const w = join(mkdtempSync(join(tmpdir(), "worktrees-")), "w");
    const add = `git worktree add ${w} claude/totals`;
    it.each([
      `${add} && ls ${w}; git push`,
      `${add} 2>&1 | tail -1\ngit push -u origin HEAD`,
      `cd ${project} && ${add} && git push`,
      `${add} && git -C ${w} log -1; npm ci && git commit -m "fix: totals" && git push`,
    ])("allows the session's own clean branch: %s", (c) => {
      expect(bash(c).status).toBe(0);
    });
    it.each([
      `${add} && cd ${w} && git push`,
      `${add} && cd ${w}/src && git push`,
      `${add} && git -C ${w} push`,
      `${add} && bash -c 'cd ${w} && git push'`,
      `${add} && bash <<'E'\ncd ${w}\ngit push\nE`,
      `${add} && cd ${w} && npm ci && cd - && git push`,
      `${add} && cd ${w} && npm ci && cd ${project}; git push`,
      `${add} && pushd ${w} && git push`,
      `${add} && (cd ${w} && npm ci); git push`,
      `${add} && cd "$W" && git push`,
      `${add} && git -C "$W" push`,
      `${add} && cd ${w} && npm run dev &\ngit push`,
      `${add} && cd ${w} | cat; git push`,
      `true || cd ${w}; ${add}; git push`,
      `${add} && cd ${w} && git switch -c 4-x && git push`,
      `${add} && git switch claude/more && git push`,
      `${add}; git checkout -t origin/claude/more; git push`,
      `${add}; git push origin claude/totals`,
      // Other ways into the worktree, or to its branch.
      `${add} && bash -c 'cd ${w} && npm ci'; git push`,
      `${add} && time -p cd ${w} && git push`,
      `${add} && A+=x cd ${w} && git push`,
      `${add} && chdir ${w} && git push`,
      `${add} && trap 'cd ${w}' DEBUG; git push`,
      `shopt -s expand_aliases\nalias g='cd ${w}'\n${add}\ng\ngit push`,
      `${add}; BASH_ENV=e.sh bash -c 'git push'`,
      `${add} && ln -s ${w}/src l && git -C l/.. push`,
      `${add} && git worktree remove ${w} && git switch claude\\/totals && git push`,
      `${add}; gh pr checkout 5; git push`,
      `${add} && git -c push.default=matching push`,
      `${add} && git push --al`,
      `${add} && git push --mirr`,
      // The worktree takes the place of the session's folder.
      `git worktree add -f ${project} claude/totals; git push`,
      `git worktree add -f . claude/totals; cd ${project}; git push`,
      `git -C ${onClaude} worktree add ${project} claude/totals && git push`,
    ])("refuses it when the folder or the branch is in doubt: %s", (c) => {
      expect(bash(c).status).toBe(2);
    });
    it.each([`${add}; git push`, `${add} || git switch -c 4-x && git push`])(
      "still counts the session's own claude/ branch: %s",
      (c) => {
        expect(bash(c, onClaude).status).toBe(2);
      },
    );
  });

  it("reads the words after a $(…)", () => {
    const body = "\"$(cat <<'EOF'\nCloses #4 (it's done)\nEOF\n)\"";
    for (const c of [
      `gh pr create --title Totals --body ${body} --head claude/totals`,
      `gh pr create --title "$(git log -1 --format=%s)" --body ${body} --head claude/totals`,
      `gh api repos/me/app/pulls -f body=${body} -f head=claude/totals`,
      'git push "$(git remote)" claude/totals',
    ])
      expect([c, bash(c).status]).toEqual([c, 2]);
    for (const c of [
      `gh pr create --title Totals --body ${body} --head 4-totals`,
      `gh pr create --title Totals --body ${body} && gh pr list --head claude/totals`,
    ])
      expect([c, bash(c).status]).toEqual([c, 0]);
  });

  it("answers fast on shells nested deeper than it reads, and refuses only what looks like a write", () => {
    const nest = (inner: string) =>
      Array.from({ length: 40 }).reduce<string>((c) => `bash -c "$(${c} x)"`, inner);
    const start = Date.now();
    expect(bash(nest("ls")).status).toBe(0);
    expect(bash(nest("git push origin claude/totals")).status).toBe(2);
    expect(bash(nest("gh pr create --head claude/totals")).status).toBe(2);
    expect(Date.now() - start).toBeLessThan(5000);
  });

  it("sees the command behind a timeout whose limit is a variable", () => {
    for (const c of [
      'timeout "$LIMIT" git push origin claude/totals',
      "timeout -k 5 ${LIMIT}s git push origin claude/totals",
      `timeout "\${LIMIT:-60}" git commit -m "${footer}"`,
      "timeout $LIMIT bash -c 'git push origin claude/totals'",
    ])
      expect([c, bash(c).status]).toEqual([c, 2]);
    expect(bash('timeout "$LIMIT" git push origin 4-totals').status).toBe(0);
  });

  it("answers fast on many pushes beside a worktree on a claude/ branch", () => {
    const w = join(mkdtempSync(join(tmpdir(), "worktrees-")), "w");
    const started = Date.now();
    expect(bash(`git worktree add ${w} claude/totals\n${"git push\n".repeat(1000)}`).status).toBe(0);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("answers fast, whatever the command looks like", () => {
    const parts = Array.from({ length: 40 }, (_, i) => `"k${i}":"v"`).join(",");
    for (const c of [
      `git -C '{${parts}}' push`,
      `git ${'-c k="v" '.repeat(40)}status`,
      `git commit -m '${"co-authored-by: ".repeat(9000)}'`,
      `git commit -m '${"<<EOF\n".repeat(20000)}'`,
      `git commit -m '\nEOF\n${"cat <<EOF\n".repeat(20000)}'`,
      `git commit -m 'x${"\r".repeat(100_000)}'`,
      `git commit -m '${"generated with claude ".repeat(6000)}'`,
      `git ${"-c a=b ".repeat(20000)}`,
    ]) {
      const start = Date.now();
      expect(bash(c).status).toBe(0);
      // Under 0.5 s here; time that grows with the square of the length takes over 5 s.
      expect(Date.now() - start).toBeLessThan(2500);
    }
  });

  it("leaves a project without a home alone", () => {
    expect(bash(blocked[0]!, repoOn("main", false)).status).toBe(0);
  });
});

describe("a project that does not use the factory is left alone", () => {
  const calls = (project: string): [string, Record<string, unknown>][] => [
    ["guard-main.mjs", { tool_name: "Bash", tool_input: { command: "git commit -m x" } }],
    ["guard-main.mjs", { tool_name: "Bash", tool_input: { command: "git push --force origin main" } }],
    ["guard-secrets.mjs", { tool_name: "Read", tool_input: { file_path: join(project, ".env") } }],
    ["guard-hygiene.mjs", { tool_name: "Bash", tool_input: { command: 'git commit -m "add factory job"' } }],
    [
      "guard-hygiene.mjs",
      { tool_name: "Write", tool_input: { file_path: join(project, "new/a.md"), content: "decision card" } },
    ],
  ];
  const statuses = (project: string, cwd: string, env: Record<string, string> = {}) =>
    calls(project).map(([hook, input]) => runHook(hook, { cwd, ...input }, env).status);
  const all = (status: number) => calls("").map(() => status);

  it("also when other projects on the machine use it, until it gets a factory home", () => {
    const plain = repoOn("main", false);
    giveHome("another-project");
    expect(statuses(plain, plain)).toEqual(all(0));
    expect(statuses(plain, plain, { CLAUDE_PROJECT_DIR: plain })).toEqual(all(0));
    giveHome(plain);
    expect(statuses(plain, plain)).toEqual(all(2));
  });

  it("is still guarded in a headless job", () => {
    const plain = repoOn("main", false);
    expect(statuses(plain, plain, { FACTORY_HEADLESS: "1" })).toEqual(all(2));
  });

  it("guards a factory project edited from a plain one, but not a loose file", () => {
    const plain = repoOn("main", false);
    const read = (file_path: string) =>
      runHook("guard-secrets.mjs", { cwd: plain, tool_name: "Read", tool_input: { file_path } }).status;
    expect(read(join(repoOn("main"), ".env"))).toBe(2);
    expect(read(join(mkdtempSync(join(tmpdir(), "loose-")), ".env"))).toBe(0);
  });

  it("outside a repository, guards as soon as any project has a home", () => {
    const outside = mkdtempSync(join(tmpdir(), "outside-"));
    const base = mkdtempSync(join(tmpdir(), "no-homes-"));
    const read = () =>
      runHook(
        "guard-secrets.mjs",
        { cwd: outside, tool_name: "Read", tool_input: { file_path: ".env" } },
        { FACTORY_HOMES: base },
      ).status;
    expect(read()).toBe(0);
    giveHome("app", base);
    expect(read()).toBe(2);
  });

  it("does not format its files", () => {
    const plain = repoOn("main", false);
    const bin = join(plain, "node_modules", ".bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "prettier"), "#!/bin/sh\ntouch formatted\n", { mode: 0o755 });
    const edit = () => {
      runHook("post-edit.mjs", { cwd: plain, tool_input: { file_path: join(plain, "a.md") } });
      return existsSync(join(plain, "formatted"));
    };
    expect(edit()).toBe(false);
    giveHome(plain);
    expect(edit()).toBe(true);
  });
});

describe("guard-holdout: building roles never see the hidden scenarios", () => {
  const base = mkdtempSync(join(tmpdir(), "holdouts-"));
  const holdout = join(base, "app");
  mkdirSync(holdout, { recursive: true });
  writeFileSync(join(holdout, "scenarios.yml"), "scenarios: []\n");
  const env = { FACTORY_HOLDOUTS: base };
  const run = (tool_input: unknown, cwd = "/work/app") =>
    runHook("guard-holdout.mjs", { cwd, tool_input }, env).status;

  it("blocks reads, edits and searches inside the holdout", () => {
    expect(run({ file_path: join(holdout, "scenarios.yml") })).toBe(2);
    expect(run({ file_path: join(holdout, "x.test.ts"), content: "x" })).toBe(2);
    expect(run({ pattern: "expect", path: holdout })).toBe(2);
    expect(run({ pattern: "**/*.ts", path: holdout })).toBe(2);
  });

  it("blocks paths that reach it through ../ or a relative path", () => {
    expect(run({ file_path: "../app/scenarios.yml" }, join(holdout, "sub"))).toBe(2);
    expect(run({ file_path: "scenarios.yml" }, holdout)).toBe(2);
  });

  it("blocks searches from a folder that contains it", () => {
    expect(run({ pattern: "settle", path: base })).toBe(2);
    expect(run({ pattern: "settle", path: "/" })).toBe(2);
    expect(run({ pattern: "settle" }, base)).toBe(2);
  });

  it("blocks commands that name it", () => {
    expect(run({ command: `cat ${holdout}/scenarios.yml` })).toBe(2);
    expect(run({ command: "ls ~/.local/share/ai-factory/holdout" })).toBe(2);
    expect(run({ command: "cat $HOME/.local/share/ai-factory/holdout/app/x" })).toBe(2);
  });

  it("allows normal work in the project and the factory home", () => {
    expect(run({ file_path: "/work/app/src/settle.ts" })).toBe(0);
    expect(run({ pattern: "settle", path: "/work/app" })).toBe(0);
    expect(run({ file_path: join(base, "..", "projects", "app", "activation.yml") })).toBe(0);
    expect(run({ command: "npm run -s test" })).toBe(0);
  });

  it("uses the same default folder as the acceptance check", async () => {
    const { holdoutBase } = await import("../src/acceptance/acceptance.js");
    const def = holdoutBase({});
    expect(def.endsWith(join(".local", "share", "ai-factory", "holdout"))).toBe(true);
    const noOverride = { FACTORY_HOLDOUTS: "" };
    const r = runHook(
      "guard-holdout.mjs",
      { cwd: "/work/app", tool_input: { file_path: join(def, "a", "b") } },
      noOverride,
    );
    expect(r.status).toBe(2);
  });
});
