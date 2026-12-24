import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const cli = resolve("factory/bin/factory.mjs");

describe("factory CLI", () => {
  it.each([["--help"], ["audit", "--help"], ["worker", "--help"]])(
    "%s prints help and runs nothing",
    (...args) => {
      const r = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", timeout: 10_000 });
      expect(r.status).toBe(0);
      expect(r.stdout).toMatch(/usage-guide\.md/);
    },
  );

  it.each([["run-issue", "12"], ["coach"]])(
    "%s says at once that it cannot run in a cloud session",
    (...args) => {
      const env = {
        ...process.env,
        CLAUDE_CODE_REMOTE: "true",
        ANTHROPIC_API_KEY: "",
        CLAUDE_CODE_OAUTH_TOKEN: "",
      };
      const r = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", timeout: 30_000, env });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("/factory:run");
    },
  );

  it("--version prints the package version", () => {
    const r = spawnSync(process.execPath, [cli, "--version"], { encoding: "utf8", timeout: 10_000 });
    expect(r.stdout.trim()).toBe(JSON.parse(readFileSync("package.json", "utf8")).version);
  });
});
