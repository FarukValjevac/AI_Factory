import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildJobArgs,
  leadAgent,
  classifyRun,
  jobPrompt,
  pauseMarker,
  readLedger,
  runJob,
  spentOn,
  type JobDeps,
} from "./job.js";
import { parseClaudeOutput } from "../evals/run.js";
import { RUN_MARKER, type RunMarker } from "../watchdog/watchdog.js";

const issue = { number: 42, title: "Export invoices as CSV", body: "Finance needs a CSV export.", url: "u" };
const budgets = { job_max_usd: 5, daily_max_usd: 8, max_retries: 1 };
const result = (o: object) => JSON.stringify({ type: "result", ...o });
/** A job in `root` whose factory home is `root/home`. */
const at = (root: string) => ({ root, home: join(root, "home") });

function deps(outputs: string[], log: string[] = []): JobDeps & { log: string[]; budgetsSeen: string[] } {
  const budgetsSeen: string[] = [];
  return {
    log,
    budgetsSeen,
    claude: (args, env) => {
      expect(env.FACTORY_HEADLESS).toBe("1");
      expect(env.FACTORY_HOME).toMatch(/home$/);
      expect(Number(env.BASH_DEFAULT_TIMEOUT_MS)).toBeGreaterThan(240 * 60_000);
      expect(Number(env.BASH_MAX_TIMEOUT_MS)).toBeGreaterThan(240 * 60_000);
      budgetsSeen.push(args[args.indexOf("--max-budget-usd") + 1] as string);
      return outputs.shift() ?? result({ subtype: "error_during_execution", is_error: true });
    },
    findPullRequest: () => "https://github.com/o/r/pull/7",
    notify: (event, text) => log.push(`notify ${event}: ${text}`),
    now: () => new Date("2026-12-18T10:00:00Z"),
  };
}

describe("job prompt and args", () => {
  it("carries the date and issue in the message, not in the cached prefix", () => {
    const p = jobPrompt(issue, "2026-12-18");
    expect(p).toContain("#42");
    expect(p).toContain("Closes #42");
    expect(p).toContain("Date: 2026-12-18");
    expect(p).not.toContain("skills/<name>");
    expect(p).toContain("--delete-branch");
    expect(p).toContain("remove the worktrees");
    expect(p).toContain("docker compose down");
    expect(jobPrompt(issue, "2026-12-18", true)).toContain("skills/<name>/SKILL.md");
    expect(buildJobArgs(issue, "d", 1).join(" ")).not.toContain("decide");
    expect(p).toMatch(/nothing of the factory may be visible/);
    const args = buildJobArgs(issue, "2026-12-18", 3.5);
    expect(args).toEqual(expect.arrayContaining(["--agent", "lead", "--max-budget-usd", "3.50"]));
    expect(args).not.toContain("--dangerously-skip-permissions");
    const extra = buildJobArgs(issue, "2026-12-18", 3.5, "lead", ["Bash(npm install *)", "Read"]);
    expect(extra).toContain("Bash(npm install *)");
    expect(extra.filter((a) => a === "Read")).toHaveLength(1);
    expect(buildJobArgs(issue, "2026-12-18", 3.5, "factory:lead")).toEqual(
      expect.arrayContaining(["--agent", "factory:lead"]),
    );
  });

  it("loads the factory as a plugin, lets it write notes to the home and names them in the prompt", () => {
    const args = buildJobArgs(issue, "d", 1, "factory:lead", [], false, {
      home: "/h/p",
      pluginDir: "/f",
      cli: "/h/p/runs/1/pinned-guards/bin/factory.mjs",
    });
    expect(args).toEqual(expect.arrayContaining(["--plugin-dir", "/f", "--add-dir", "/h/p"]));
    expect(args).toContain("Bash(node /h/p/runs/1/pinned-guards/bin/factory.mjs log-decision *)");
    const prompt = args[args.indexOf("-p") + 1]!;
    expect(prompt).toContain("/h/p/jobs/42/");
    expect(prompt).toContain("never copy them into it or commit them");
    expect(prompt).toContain("node /h/p/runs/1/pinned-guards/bin/factory.mjs <command>");
  });

  it("uses the project's own Lead when it has one, else the plugin's", () => {
    const root = mkdtempSync(join(tmpdir(), "lead-"));
    expect(leadAgent(root)).toBe("factory:lead");
    mkdirSync(join(root, ".claude", "agents"), { recursive: true });
    writeFileSync(join(root, ".claude", "agents", "lead.md"), "---\nname: lead\n---\n");
    expect(leadAgent(root)).toBe("lead");
    expect(leadAgent(resolve("."))).toBe("lead");
  });
});

describe("classifyRun", () => {
  it("separates success, budget stops, owner pauses and crashes", () => {
    const ok = result({ subtype: "success", is_error: false, total_cost_usd: 1 });
    expect(classifyRun(parseClaudeOutput(ok), false)).toEqual({ status: "done", retry: false });
    const budget = result({ subtype: "error_max_budget_usd", is_error: true });
    expect(classifyRun(parseClaudeOutput(budget), false)).toEqual({
      status: "budget_exceeded",
      retry: false,
    });
    const paused = `{"type":"user","message":"Paused: the owner has not approved this yet."}\n${result({ subtype: "error_during_execution", is_error: true })}`;
    expect(classifyRun(parseClaudeOutput(paused), true)).toEqual({ status: "paused", retry: false });
    // A decision that could not reach the owner pauses the job even when the Lead ends its turn cleanly.
    expect(classifyRun(parseClaudeOutput(ok), true)).toEqual({ status: "paused", retry: false });
    const crash = result({ subtype: "error_during_execution", is_error: true });
    expect(classifyRun(parseClaudeOutput(crash), false)).toEqual({ status: "failed", retry: true });
    // Quoting the pause text (e.g. reading the README) is not a pause; only the bridge's marker is.
    const quoted = `{"type":"user","message":"the line that says Paused: waiting"}\n${result({ subtype: "error_during_execution", is_error: true })}`;
    expect(classifyRun(parseClaudeOutput(quoted), false)).toEqual({ status: "failed", retry: true });
  });
});

describe("runJob", () => {
  it("finishes, tells the owner, posts nothing to the project and records the spend in the home", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const d = deps([result({ subtype: "success", is_error: false, total_cost_usd: 2.5, result: "Done." })]);
    const r = runJob(at(root), issue, budgets, d);
    expect(r).toMatchObject({
      status: "done",
      attempts: 1,
      costUsd: 2.5,
      pullRequest: "https://github.com/o/r/pull/7",
    });
    expect(d.log.join("\n")).toContain("Pull request ready: https://github.com/o/r/pull/7");
    expect(readLedger(join(root, "home"))).toEqual([
      { day: "2026-12-18", issue: 42, costUsd: 2.5, status: "done" },
    ]);
  });

  it("stops cleanly on the job budget, warns the owner and does not retry", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const d = deps([result({ subtype: "error_max_budget_usd", is_error: true, total_cost_usd: 5 })]);
    const r = runJob(at(root), issue, budgets, d);
    expect(r).toMatchObject({ status: "budget_exceeded", attempts: 1 });
    expect(d.log.some((l) => l.startsWith("notify budget_warning"))).toBe(true);
  });

  it("pauses when the approval bridge left its marker, and ignores a stale one", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    mkdirSync(join(root, "home", "state"), { recursive: true });
    writeFileSync(pauseMarker(join(root, "home")), "{}\n"); // left over from an earlier run: must not count
    const interrupted = result({ subtype: "error_during_execution", is_error: true, total_cost_usd: 1 });
    const d = deps([]);
    let calls = 0;
    d.claude = () => {
      calls++;
      expect(existsSync(pauseMarker(join(root, "home")))).toBe(false);
      if (calls === 1)
        return result({ subtype: "error_during_execution", is_error: true, total_cost_usd: 1 });
      writeFileSync(pauseMarker(join(root, "home")), "{}\n"); // the bridge stopped this attempt for the owner
      return interrupted;
    };
    const r = runJob(at(root), issue, budgets, d);
    expect(r).toMatchObject({ status: "paused", attempts: 2 });
  });

  it("retries a crash once, with only the budget that is left", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const d = deps([
      result({ subtype: "error_during_execution", is_error: true, total_cost_usd: 1 }),
      result({ subtype: "success", is_error: false, total_cost_usd: 1 }),
    ]);
    const r = runJob(at(root), issue, budgets, d);
    expect(r).toMatchObject({ status: "done", attempts: 2, costUsd: 2 });
    expect(d.budgetsSeen).toEqual(["5.00", "4.00"]);
  });

  it("never lets one job spend past the daily cap", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    runJob(
      at(root),
      issue,
      budgets,
      deps([result({ subtype: "success", is_error: false, total_cost_usd: 6 })]),
    );
    const d = deps([result({ subtype: "success", is_error: false, total_cost_usd: 1 })]);
    runJob(at(root), { ...issue, number: 43 }, budgets, d);
    expect(d.budgetsSeen).toEqual(["2.00"]);
    expect(spentOn(readLedger(join(root, "home")), "2026-12-18")).toBe(7);
  });

  it("refuses to start once the day's budget is spent", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    runJob(
      at(root),
      issue,
      budgets,
      deps([result({ subtype: "success", is_error: false, total_cost_usd: 8 })]),
    );
    const d = deps([]);
    const r = runJob(at(root), { ...issue, number: 43 }, budgets, d);
    expect(r).toMatchObject({ status: "refused_daily_cap", attempts: 0 });
    expect(d.budgetsSeen).toEqual([]);
    expect(d.log.join("\n")).toContain("Daily cap reached");
  });

  it("keeps each attempt's output for later inspection", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    runJob(
      at(root),
      issue,
      budgets,
      deps([result({ subtype: "success", is_error: false, total_cost_usd: 1 })]),
    );
    const runs = readFileSync(join(root, "home", "runs", "ledger.jsonl"), "utf8");
    expect(runs).toContain('"issue":42');
  });

  it("marks the run as running for the watchdog and hands the runner the live log file", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const seen: { logFile: string; marker: RunMarker }[] = [];
    const d = deps([result({ subtype: "error_during_execution", is_error: true, total_cost_usd: 1 })]);
    const inner = d.claude;
    d.claude = (args, env, logFile) => {
      const marker = JSON.parse(readFileSync(join(dirname(logFile), RUN_MARKER), "utf8")) as RunMarker;
      seen.push({ logFile, marker });
      return inner(args, env, logFile);
    };
    runJob(at(root), issue, budgets, d);
    expect(seen.map((s) => basename(s.logFile))).toEqual(["attempt-1.jsonl", "attempt-2.jsonl"]);
    expect(seen.map((s) => s.marker.attempt)).toEqual([1, 2]);
    expect(seen[0]!.marker).toMatchObject({ pid: process.pid, issue: 42, capUsd: 5 });
    expect(existsSync(join(dirname(seen[0]!.logFile), RUN_MARKER))).toBe(false); // gone when the job ends
    expect(readFileSync(seen[1]!.logFile, "utf8")).toContain('"type":"result"');
  });
});
