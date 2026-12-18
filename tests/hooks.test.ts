import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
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
    const r = runHook("permission-bridge.mjs", request, {
      ...offline,
      FACTORY_HEADLESS: "1",
      CLAUDE_PROJECT_DIR: mkdtempSync(join(tmpdir(), "no-bridge-")),
    });
    expect(JSON.parse(r.stdout).hookSpecificOutput.decision).toMatchObject({
      behavior: "deny",
      interrupt: true,
    });
  }, 60_000);
});
