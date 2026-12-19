import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const hooks = resolve(".claude/hooks");

function runHook(name: string, input: unknown, env: Record<string, string> = {}) {
  return spawnSync("node", [join(hooks, name)], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

function repoOn(branch: string): string {
  const dir = mkdtempSync(join(tmpdir(), "factory-hook-"));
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
    '#!/bin/sh\nif [ "$1 $2" = "pr view" ]; then [ "$FAKE_BASE" = fail ] && exit 1; echo "$FAKE_BASE"; echo "$@" > "$FAKE_LOG"; exit 0; fi\nif [ "$1 $2" = "repo view" ]; then echo main; exit 0; fi\nexit 1\n',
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

  it("leaves interactive sessions alone", () => {
    expect(run("gh pr merge 10 --squash", "main", "0").status).toBe(0);
  });
});

describe("guard-main", () => {
  it("blocks git commit on main", () => {
    const r = runHook("guard-main.mjs", { cwd: repoOn("main"), tool_input: { command: "git commit -m x" } });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/Blocked/);
  });

  it("allows git commit on a feature branch", () => {
    const r = runHook("guard-main.mjs", {
      cwd: repoOn("7-feature"),
      tool_input: { command: "git commit -m x" },
    });
    expect(r.status).toBe(0);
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
