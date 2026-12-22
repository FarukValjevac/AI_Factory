import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { compareAll, compareReport, loadSamples, type Runner } from "./compare.js";

const answer = (text: string, model: string, costUsd = 0) => ({ text, model, costUsd, ms: 1 });

describe("delegate comparison", () => {
  it("loads the committed synthetic samples with their instruction", () => {
    const samples = loadSamples(resolve("evals/delegate-samples"));
    expect(samples.map((s) => s.kind)).toEqual(["job-log", "job-log", "telegram", "telegram"]);
    expect(samples[0]?.prompt).toMatch(/^Summarise this job log[^\n]+\n\njob 118/);
  });

  it("refuses a sample whose kind it does not know", () => {
    const dir = mkdtempSync(join(tmpdir(), "samples-"));
    writeFileSync(join(dir, "email-1.md"), "hi");
    expect(() => loadSamples(dir)).toThrow(/must start with job-log- or telegram-/);
  });

  it("reports a failed call and puts both answers side by side", async () => {
    const dir = mkdtempSync(join(tmpdir(), "samples-"));
    writeFileSync(join(dir, "telegram-1.md"), "two jobs ran");
    const delegate: Runner = () => Promise.resolve(answer("line 1\nline | 2", "v/cheap", 0.0004));
    const claude: Runner = () => Promise.reject(new Error("usage limit"));
    const rows = await compareAll(loadSamples(dir), delegate, claude);
    const md = compareReport(rows, "2026-12-22");
    expect(md).toContain("| telegram-1 | telegram-update | v/cheap | $0.0004 | 1 | ? | $0.0000 |");
    expect(md).toContain("| line 1<br>line \\| 2 | **failed:** usage limit |");
    expect(md).toContain("Verdict: _to fill in_");
  });

  it("runs end to end with the fake provider and a stubbed claude", () => {
    const dir = mkdtempSync(join(tmpdir(), "compare-"));
    const bin = join(dir, "bin");
    mkdirSync(bin);
    const result = { type: "result", subtype: "success", result: "Claude summary", total_cost_usd: 0.012 };
    writeFileSync(
      join(bin, "claude"),
      `#!/bin/sh\n{ printf "%s " "$1"; shift 2; echo "$@"; } >> "${join(dir, "claude-args")}"\necho '${JSON.stringify({ ...result, modelUsage: { "claude-stub": {} } })}'\n`,
    );
    chmodSync(join(bin, "claude"), 0o755);
    const out = join(dir, "report.md");
    const r = spawnSync(
      resolve("node_modules/.bin/tsx"),
      ["scripts/delegate-compare.ts", "--out", out, "--claude-model", "haiku"],
      {
        encoding: "utf8",
        env: {
          PATH: `${bin}${delimiter}${process.env.PATH}`,
          HOME: dir,
          FACTORY_MODEL_PROVIDER: "fake",
          FACTORY_MODEL_USAGE_LOG: join(dir, "usage.jsonl"),
        },
      },
    );
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("4 samples compared, 0 with a failed call");
    const md = readFileSync(out, "utf8");
    expect(md).toMatch(
      /\| job-log-1 \| job-log-summary \| \S+ \| \$0\.0000 \| \d+ \| claude-stub \| \$0\.0120 \|/,
    );
    expect(md).toMatch(/\| fake answer from \S+: Summarise this job log.* \| Claude summary \|/);
    expect(md).toContain("| **Total** | | | $0.0000 | | | $0.0480 | |");
    const calls = readFileSync(join(dir, "claude-args"), "utf8").trim().split("\n");
    expect(calls).toHaveLength(4);
    expect(calls[0]).toBe("-p --output-format json --no-session-persistence --model haiku");
  });
});
