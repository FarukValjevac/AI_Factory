import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildClaudeArgs, parseClaudeOutput, readDecisions, runTask } from "./run.js";
import { loadTasks } from "./task.js";

const evalsRoot = join(process.cwd(), "evals");
const [task] = loadTasks(evalsRoot, ["b01"]);
if (!task) throw new Error("task b01 missing");

const ok = (stdout: string): SpawnSyncReturns<string> =>
  ({ pid: 0, output: [], stdout, stderr: "", status: 0, signal: null }) as SpawnSyncReturns<string>;

const claudeJson = JSON.stringify({
  subtype: "success",
  is_error: false,
  num_turns: 12,
  duration_ms: 90_000,
  total_cost_usd: 0.42,
  result: "Fixed rounding.",
  usage: {
    input_tokens: 100,
    output_tokens: 2000,
    cache_read_input_tokens: 50_000,
    cache_creation_input_tokens: 8000,
  },
});

describe("buildClaudeArgs", () => {
  it("runs the lead headless with the task budget and eval instructions", () => {
    const args = buildClaudeArgs(task, { factoryRoot: "/f" });
    expect(args).toEqual(
      expect.arrayContaining(["-p", "--agent", "lead", "--output-format", "stream-json", "--verbose"]),
    );
    expect(args[args.indexOf("--max-budget-usd") + 1]).toBe(String(task.budget_usd));
    expect(args).not.toContain("--model");
    expect(buildClaudeArgs(task, { factoryRoot: "/f", model: "haiku" })).toEqual(
      expect.arrayContaining(["--model", "haiku"]),
    );
  });
});

describe("parseClaudeOutput", () => {
  it("reads cost, turns and cache usage", () => {
    expect(parseClaudeOutput(claudeJson)).toMatchObject({
      ok: true,
      turns: 12,
      costUsd: 0.42,
      cacheReadTokens: 50_000,
      cacheCreationTokens: 8000,
    });
  });

  it("treats errors and non-JSON output as failed runs", () => {
    expect(parseClaudeOutput(JSON.stringify({ subtype: "error_max_budget_usd", is_error: true })).ok).toBe(
      false,
    );
    expect(parseClaudeOutput("Error: not logged in")).toMatchObject({ ok: false, subtype: "no_output" });
  });
});

describe("readDecisions", () => {
  it("counts one decision per non-empty line, ignoring headings", () => {
    expect(
      readDecisions("# Decisions\n\n- new_dependency: no - not needed\nscope_change: keep - fits\n"),
    ).toEqual(["new_dependency: no - not needed", "scope_change: keep - fits"]);
  });
});

describe("runTask", () => {
  it("scores a run whose agent applied the fix, and counts its decisions", () => {
    const fake = (cmd: string, args: string[], cwd: string) => {
      if (cmd === "claude") {
        // Stand-in for the agent: restore the original file and record one decision.
        const original = join(evalsRoot, "fixtures", task.fixture, "src", "money.ts");
        writeFileSync(join(cwd, "src", "money.ts"), readFileSync(original, "utf8"));
        writeFileSync(join(cwd, "EVAL_DECISIONS.md"), "- architecture_choice: keep - small fix\n");
        return ok(claudeJson);
      }
      return spawnSync(cmd, args, { cwd, encoding: "utf8" });
    };
    const result = runTask(evalsRoot, task, { factoryRoot: process.cwd() }, fake);
    expect(result.passed).toBe(true);
    expect(result.interventions).toBe(1);
    expect(result.usage.costUsd).toBe(0.42);
    expect(result.diff).toContain("money.ts");
  }, 120_000);

  it("fails a run where the agent changed nothing", () => {
    const fake = (cmd: string, args: string[], cwd: string) =>
      cmd === "claude" ? ok(claudeJson) : spawnSync(cmd, args, { cwd, encoding: "utf8" });
    const result = runTask(evalsRoot, task, { factoryRoot: process.cwd() }, fake);
    expect(result.passed).toBe(false);
    expect(result.interventions).toBe(0);
  }, 120_000);
});
