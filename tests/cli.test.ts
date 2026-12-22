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

  it("--version prints the package version", () => {
    const r = spawnSync(process.execPath, [cli, "--version"], { encoding: "utf8", timeout: 10_000 });
    expect(r.stdout.trim()).toBe(JSON.parse(readFileSync("package.json", "utf8")).version);
  });
});
