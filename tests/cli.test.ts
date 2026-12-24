import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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

  it.each([["run-issue", "12"], ["coach"], ["garden"]])(
    "%s says at once that it cannot run in a cloud session",
    (...args) => {
      const env = { ...process.env, CLAUDE_CODE_REMOTE: "true" };
      const r = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", timeout: 30_000, env });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("/factory:run");
    },
  );

  it("--version prints the package version", () => {
    const r = spawnSync(process.execPath, [cli, "--version"], { encoding: "utf8", timeout: 10_000 });
    expect(r.stdout.trim()).toBe(JSON.parse(readFileSync("package.json", "utf8")).version);
  });

  describe("telegram off | on | status", () => {
    const run = (home: string, args: string[], env = {}) => {
      const r = spawnSync(process.execPath, [cli, ...args], {
        encoding: "utf8",
        timeout: 10_000,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          FACTORY_TELEGRAM_BOT_TOKEN: "t",
          FACTORY_TELEGRAM_OWNER_ID: "42",
          ...env,
        },
      });
      return { status: r.status, text: r.stdout + r.stderr, json: () => JSON.parse(r.stdout) as object };
    };
    const newHome = () => mkdtempSync(join(tmpdir(), "cli-telegram-"));

    it("switches it off and on again, and off wins over the shell", () => {
      const home = newHome();
      expect(run(home, ["telegram", "off"]).json()).toMatchObject({ telegram: "off" });
      expect(run(home, ["telegram", "status"], { FACTORY_TELEGRAM: "on" }).json()).toEqual({
        telegram: "off",
      });
      expect(run(home, ["listen"])).toMatchObject({ status: 3 });
      expect(run(home, ["telegram-whoami"])).toMatchObject({ status: 2 });
      expect(run(home, ["telegram", "on"]).json()).toMatchObject({ telegram: "on" });
      expect(run(home, ["telegram"]).json()).toEqual({ telegram: "on" });
    }, 30_000);

    it("says so when the shell still switches it off", () => {
      const home = newHome();
      run(home, ["telegram", "off"]); // in the file too
      const r = run(home, ["telegram", "on"], { FACTORY_TELEGRAM: "off" });
      expect(r.json()).toMatchObject({
        telegram: "off",
        note: expect.stringContaining("Still off") as string,
      });
    });

    it("leaves a cloud session's switch to its environment", () => {
      expect(run(newHome(), ["telegram", "off"], { CLAUDE_CODE_REMOTE: "true" })).toMatchObject({
        status: 2,
      });
    });
  });
});
