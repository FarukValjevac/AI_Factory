import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runTask } from "../evals/run.js";
import { loadTasks } from "../evals/task.js";
import { parseCodexOutput } from "./codex.js";
import { parseOpencodeOutput } from "./opencode.js";
import { gitGuard, runtimeName } from "./runtime.js";
import { detectHost, hostModel } from "./index.js";

const lines = (...events: object[]) => events.map((e) => JSON.stringify(e)).join("\n");

describe("runtimeName", () => {
  it("takes the flag, then FACTORY_RUNTIME, then claude", () => {
    expect(runtimeName(undefined, {})).toBe("claude");
    expect(runtimeName(undefined, { FACTORY_RUNTIME: "codex" })).toBe("codex");
    expect(runtimeName("opencode", { FACTORY_RUNTIME: "codex" })).toBe("opencode");
    expect(() => runtimeName("kimi", {})).toThrow(/unknown runtime "kimi"/);
  });
});

describe("parseCodexOutput", () => {
  it("sums turn usage, keeps the cached part apart and the last message as summary", () => {
    const { usage, calls } = parseCodexOutput(
      lines(
        { type: "thread.started", thread_id: "t" },
        { type: "item.completed", item: { type: "agent_message", text: "Done." } },
        {
          type: "turn.completed",
          usage: { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 50 },
        },
      ),
      "gpt-x",
    );
    expect(usage).toMatchObject({
      ok: true,
      subtype: "success",
      turns: 1,
      inputTokens: 200,
      cacheReadTokens: 800,
    });
    expect(usage.summary).toBe("Done.");
    expect(calls).toEqual([
      expect.objectContaining({ agent: "lead", model: "gpt-x", output: 50, costUsd: 0 }),
    ]);
  });

  it("reports a failed turn as an error and no events as no output", () => {
    expect(parseCodexOutput(lines({ type: "turn.failed", error: { message: "x" } })).usage.ok).toBe(false);
    expect(parseCodexOutput("not json").usage.subtype).toBe("no_output");
  });
});

describe("parseOpencodeOutput", () => {
  it("sums step costs and tokens; done when the last step stopped", () => {
    const step = (reason: string, cost: number) => ({
      type: "step_finish",
      part: {
        type: "step-finish",
        reason,
        cost,
        tokens: { input: 100, output: 10, reasoning: 5, cache: { read: 900, write: 0 } },
      },
    });
    const { usage, calls } = parseOpencodeOutput(
      lines(step("tool-calls", 0.01), { type: "text", part: { text: "Refactored." } }, step("stop", 0.02)),
    );
    expect(usage).toMatchObject({
      ok: true,
      turns: 2,
      inputTokens: 200,
      outputTokens: 30,
      cacheReadTokens: 1800,
    });
    expect(usage.costUsd).toBeCloseTo(0.03);
    expect(usage.summary).toBe("Refactored.");
    expect(calls).toHaveLength(2);
    expect(parseOpencodeOutput(lines(step("tool-calls", 0.01))).usage.ok).toBe(false);
  });
});

describe("gitGuard", () => {
  const repo = mkdtempSync(join(tmpdir(), "git-guard-"));
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  const guard = join(gitGuard(repo), "git");
  const git = (...a: string[]) => spawnSync(guard, a, { cwd: repo, encoding: "utf8" });

  it("blocks force pushes and pushes from or to main, passes the rest to git", () => {
    expect(git("push", "origin", "feature").stderr).toContain("Blocked by the factory"); // on main
    spawnSync("git", ["checkout", "-q", "-b", "feature"], { cwd: repo });
    expect(git("push", "--force", "origin", "feature").stderr).toContain("Blocked");
    expect(git("push", "origin", "HEAD:main").stderr).toContain("Blocked");
    const allowed = git("push", "origin", "feature");
    expect(allowed.stderr).not.toContain("Blocked"); // real git: fails only for the missing remote
    expect(git("status", "--short").status).toBe(0);
    rmSync(repo, { recursive: true, force: true });
  });
});

describe("runTask with a stub orchestrator on PATH", () => {
  const evalsRoot = join(process.cwd(), "evals");
  const [task] = loadTasks(evalsRoot, ["b01"]);
  if (!task) throw new Error("task b01 missing");
  const fixed = join(evalsRoot, "fixtures", task.fixture as string, "src", "money.ts");
  const saved = { PATH: process.env.PATH, KEY: process.env.FACTORY_OPENROUTER_API_KEY };
  afterEach(() => {
    process.env.PATH = saved.PATH;
    if (saved.KEY === undefined) delete process.env.FACTORY_OPENROUTER_API_KEY;
    else process.env.FACTORY_OPENROUTER_API_KEY = saved.KEY;
  });

  /** A fake `<bin>` that applies the fix, records its arguments and environment, and prints `events`. */
  function stub(bin: string, events: string): string {
    const dir = mkdtempSync(join(tmpdir(), "stub-"));
    writeFileSync(join(dir, "events"), events);
    writeFileSync(
      join(dir, bin),
      `#!/bin/sh\ncp "${fixed}" src/money.ts\nprintf '%s\\n' "$@" > "${dir}/args"\n` +
        `{ command -v git; echo "key=$OPENROUTER_API_KEY"; echo "config=$OPENCODE_CONFIG"; } > "${dir}/env"\ncat "${dir}/events"\n`,
    );
    chmodSync(join(dir, bin), 0o755);
    process.env.PATH = `${dir}:${saved.PATH ?? ""}`;
    return dir;
  }

  it("codex: sandboxed, approvals off, git guarded, task scored with its tokens", () => {
    const dir = stub(
      "codex",
      lines({
        type: "turn.completed",
        usage: { input_tokens: 500, cached_input_tokens: 0, output_tokens: 40 },
      }),
    );
    const r = runTask(evalsRoot, task, { factoryRoot: process.cwd(), runtime: "codex" });
    const args = readFileSync(join(dir, "args"), "utf8");
    expect(args).toContain("workspace-write");
    expect(args).toContain('approval_policy="never"');
    expect(args).toContain("You are the factory's Lead");
    expect(readFileSync(join(dir, "env"), "utf8")).toContain(".factory/guard/git");
    expect(r.passed).toBe(true);
    expect(r.usage).toMatchObject({ ok: true, inputTokens: 500, outputTokens: 40 });
    expect(r.diff).toContain("money.ts");
    expect(r.diff).not.toContain(".factory");
  }, 120_000);

  it("opencode: OpenRouter key and permission config passed, cost from the steps", () => {
    process.env.FACTORY_OPENROUTER_API_KEY = "test-key";
    const dir = stub(
      "opencode",
      lines({ type: "step_finish", part: { reason: "stop", cost: 0.05, tokens: { input: 10, output: 2 } } }),
    );
    const r = runTask(evalsRoot, task, {
      factoryRoot: process.cwd(),
      runtime: "opencode",
      model: "openrouter/vendor/model",
    });
    const env = readFileSync(join(dir, "env"), "utf8");
    expect(env).toContain("key=test-key");
    expect(env).toMatch(/config=.*\.factory\/opencode\.json/);
    expect(readFileSync(join(dir, "args"), "utf8")).toContain("openrouter/vendor/model");
    expect(r.passed).toBe(true);
    expect(r.usage.costUsd).toBe(0.05);
  }, 120_000);
});

describe("the host's models and detection", () => {
  it("fills a level with the agent's model and passes model names through", () => {
    expect(hostModel("claude", "strong")).toBe("opus");
    expect(hostModel("claude", "cheap")).toBe("haiku");
    expect(hostModel("claude", "fable")).toBe("fable");
    expect(() => hostModel("opencode", "mid")).toThrow(/no model for "mid"/);
  });

  it("detects the agent from the variables it sets", () => {
    expect(detectHost({ CLAUDECODE: "1" })).toBe("claude");
    expect(detectHost({ CODEX_SANDBOX: "seatbelt" })).toBe("codex");
    expect(detectHost({})).toBeUndefined();
  });
});
