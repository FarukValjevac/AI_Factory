import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// `factory delegate` end to end, through the committed bundle, with the fake provider and a throwaway HOME.
const cli = resolve("factory/bin/factory.mjs");

function delegate(args: string[], stdin = "") {
  const dir = mkdtempSync(join(tmpdir(), "delegate-"));
  const rules = join(dir, "rules.yml");
  writeFileSync(rules, '- match: "build log"\n  reply: "Two tests failed in the parser."\n');
  const log = join(dir, "usage.jsonl");
  const r = spawnSync("node", [cli, "--project", dir, "delegate", ...args], {
    cwd: dir,
    input: stdin,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      FACTORY_MODEL_PROVIDER: "fake",
      FACTORY_FAKE_MODEL_RULES: rules,
      FACTORY_MODEL_USAGE_LOG: log,
    },
  });
  return { ...r, dir, log };
}

describe("factory delegate", () => {
  it("routes stdin to the capability's first model and logs the call", () => {
    const r = delegate(["summaries", "--task", "job-log", "--product", "demo"], "Summarise this build log");
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("Two tests failed in the parser.\n");
    expect(r.stderr).toMatch(/^delegate: \S+ · \d+ in, \d+ out, 0 cached · \$0\.0000/m);
    const line = JSON.parse(readFileSync(r.log, "utf8").trim()) as Record<string, unknown>;
    expect(line).toMatchObject({
      provider: "fake",
      capability: "summaries",
      task: "job-log",
      product: "demo",
    });
    expect(r.stderr).toContain(String(line.model));
  });

  it("reads --input and writes --out", () => {
    const dir = mkdtempSync(join(tmpdir(), "delegate-io-"));
    writeFileSync(join(dir, "in.txt"), "a build log to shorten");
    const out = join(dir, "out.txt");
    const r = delegate(["summaries", "--input", join(dir, "in.txt"), "--out", out]);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
    expect(readFileSync(out, "utf8")).toBe("Two tests failed in the parser.");
  });

  it("rejects an unknown capability", () => {
    const r = delegate(["juggling"]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("capabilities: planning");
  });
});
