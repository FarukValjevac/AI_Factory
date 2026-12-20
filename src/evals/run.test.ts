import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { ActivationSchema } from "../config/activation.js";
import {
  applyRoleOverrides,
  buildClaudeArgs,
  invalidRun,
  notStarted,
  runWithRetry,
  type RunUsage,
  type TaskResult,
  parseClaudeOutput,
  parseRoleOverrides,
  readDecisions,
  runTask,
} from "./run.js";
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

describe("invalidRun", () => {
  const out = (o: object) => parseClaudeOutput(JSON.stringify({ type: "result", ...o }));
  it("flags a run that reports success with no usage (plan limit reached, not logged in)", () => {
    expect(invalidRun(out({ subtype: "success", is_error: false, num_turns: 1, total_cost_usd: 0 }))).toBe(
      true,
    );
  });
  it("keeps real runs, failed ones included, and dry runs", () => {
    expect(invalidRun(out({ subtype: "success", num_turns: 16, total_cost_usd: 0.88 }))).toBe(false);
    expect(invalidRun(out({ subtype: "error_max_budget_usd", is_error: true, total_cost_usd: 5 }))).toBe(
      false,
    );
    expect(invalidRun(parseClaudeOutput(""))).toBe(false); // dry run: no output at all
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
        const original = join(evalsRoot, "fixtures", task.fixture as string, "src", "money.ts");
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

describe("role trial arms (dry run with a dummy role)", () => {
  /** A copy of this factory with a dummy role on trial. */
  function factoryWithDummyRole(): string {
    const root = mkdtempSync(join(tmpdir(), "factory-trial-"));
    for (const part of [".claude", "factory"]) cpSync(part, join(root, part), { recursive: true });
    writeFileSync(
      join(root, ".claude/agents/dummy.md"),
      "---\nname: dummy\ndescription: Dummy role for the trial dry run.\n---\n\nDo nothing.\n",
    );
    const path = join(root, "factory/activation.yml");
    writeFileSync(
      path,
      // Added next to any roles already on trial.
      readFileSync(path, "utf8").replace(
        /^trials:( \{\})?$/m,
        'trials:\n  dummy: { level: L1, job_types: [bug_fix], issue: 41, hypothesis: "dry run of the protocol" }',
      ),
    );
    return root;
  }

  /** Runs one arm and returns what the agent would have seen: its activation and whether the role file exists. */
  function seen(factoryRoot: string, opts: { exclude?: string[]; trialRole?: string }) {
    let activation: unknown;
    let roleFile = false;
    const fake = (cmd: string, args: string[], cwd: string) => {
      if (cmd === "claude") {
        activation = ActivationSchema.parse(parse(readFileSync(join(cwd, "factory/activation.yml"), "utf8")));
        roleFile = existsSync(join(cwd, ".claude/agents/dummy.md"));
        return ok(claudeJson);
      }
      return spawnSync(cmd, args, { cwd, encoding: "utf8" });
    };
    if (!task) throw new Error("task b01 missing");
    runTask(evalsRoot, task, { factoryRoot, ...opts }, fake);
    return { activation: activation as ReturnType<typeof ActivationSchema.parse>, roleFile };
  }

  it("the with arm makes the trial role core in its job types; the without arm hides it", () => {
    const root = factoryWithDummyRole();
    try {
      const withArm = seen(root, { trialRole: "dummy" });
      expect(withArm.roleFile).toBe(true);
      expect(withArm.activation.roles.dummy).toBe("L1");
      expect(withArm.activation.job_types.bug_fix?.roles).toContain("dummy");
      expect(withArm.activation.trials).not.toHaveProperty("dummy");

      const without = seen(root, { exclude: [".claude/agents/dummy.md"] });
      expect(without.roleFile).toBe(false);
      expect(without.activation.roles.dummy).toBeUndefined();
      expect(without.activation.job_types.bug_fix?.roles).not.toContain("dummy");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("role overrides", () => {
  it("parses role=model[:effort] and rejects bad values", () => {
    expect(parseRoleOverrides("implementer=sonnet,lead=:medium,reviewer=sonnet:high")).toEqual({
      implementer: { model: "sonnet" },
      lead: { effort: "medium" },
      reviewer: { model: "sonnet", effort: "high" },
    });
    expect(() => parseRoleOverrides("implementer=gpt")).toThrow(/unknown model/);
    expect(() => parseRoleOverrides("lead=:huge")).toThrow(/unknown effort/);
    expect(() => parseRoleOverrides("lead=")).toThrow(/sets nothing/);
  });

  it("rewrites only the front matter of the role in the workdir copy", () => {
    const work = mkdtempSync(join(tmpdir(), "roles-"));
    mkdirSync(join(work, ".claude", "agents"), { recursive: true });
    const file = join(work, ".claude", "agents", "implementer.md");
    writeFileSync(
      file,
      "---\nname: implementer\nmodel: opus\neffort: medium\n---\nBody mentions model: opus.\n",
    );
    applyRoleOverrides(work, { implementer: { model: "sonnet" } });
    expect(readFileSync(file, "utf8")).toBe(
      "---\nname: implementer\neffort: medium\nmodel: sonnet\n---\nBody mentions model: opus.\n",
    );
    expect(() => applyRoleOverrides(work, { ghost: { model: "haiku" } })).toThrow(/no role "ghost"/);
  });
});

describe("tasks the model never started (#207)", () => {
  const result = (usage: Partial<RunUsage>, id = "b01") =>
    ({ id, passed: false, usage: { ...parseClaudeOutput(""), ...usage } }) as TaskResult;
  const started = { subtype: "success", ok: true, turns: 12, costUsd: 0.8 };

  it("recognises a run with no output, no turns and no cost", () => {
    expect(notStarted(parseClaudeOutput(""))).toBe(true);
    expect(notStarted(parseClaudeOutput("Error: crashed"))).toBe(true);
    expect(notStarted(result(started).usage)).toBe(false);
    expect(notStarted(result({ subtype: "error_max_turns", turns: 30, costUsd: 2 }).usage)).toBe(false);
  });

  it("retries once and keeps the second result when it starts", () => {
    const runs = [result({}), { ...result(started), passed: true }];
    const log: string[] = [];
    const r = runWithRetry(
      () => runs.shift() as TaskResult,
      false,
      (m) => log.push(m),
    );
    expect(r.passed).toBe(true);
    expect(r.notStarted).toBeUndefined();
    expect(log).toHaveLength(1);
  });

  it("marks a task that never starts as not started instead of failed", () => {
    let calls = 0;
    const r = runWithRetry(
      () => (calls++, result({})),
      false,
      () => undefined,
    );
    expect(calls).toBe(2);
    expect(r.notStarted).toBe(true);
  });

  it("does not retry dry runs or runs that started", () => {
    let calls = 0;
    runWithRetry(() => (calls++, result({})), true);
    runWithRetry(() => (calls++, result(started)), false);
    expect(calls).toBe(2);
  });
});
