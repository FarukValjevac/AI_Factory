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
