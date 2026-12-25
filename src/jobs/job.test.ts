import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildJobArgs,
  leadAgent,
  classifyRun,
  closesIssue,
  completionCheck,
  jobExitCode,
  jobPrompt,
  RESUME_NOTE,
  pauseMarker,
  readLedger,
  trustedAuthor,
  runJob,
  spentOn,
  type JobDeps,
} from "./job.js";
import { readWaiting, writeWaiting } from "./waiting.js";
import { parseClaudeOutput } from "../evals/run.js";
import { RUN_MARKER, type RunMarker } from "../watchdog/watchdog.js";

const issue = { number: 42, title: "Export invoices as CSV", body: "Finance needs a CSV export.", url: "u" };
const budgets = { job_max_usd: 5, daily_max_usd: 8, max_retries: 1, plan_max_percent: 90 };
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
  it("makes CI the first task in a project where it does not run", () => {
    const args = (root: string) => buildJobArgs(issue, "d", 5, "lead", [], false, undefined, false, root)[1];
    expect(args(mkdtempSync(join(tmpdir(), "no-ci-")))).toContain("Running CI is a requirement");
    expect(args(resolve("."))).not.toContain("Running CI is a requirement");
  });

  it("carries the date and issue in the message, not in the cached prefix", () => {
    const p = jobPrompt(issue, "2026-12-18");
    expect(p).toContain("#42");
    expect(p).toContain("Closes #42");
    expect(p).toContain("Date: 2026-12-18");
    expect(p).not.toContain("skills/<name>");
    expect(p).toContain("--delete-branch");
    expect(p).toContain("remove the worktrees");
    expect(p).toContain("docker compose down");
    expect(p).toContain("Depth `light` (no reviewer)");
    expect(p).toMatch(
      /Do all edits in git worktrees: leave the main checkout on the default branch and clean/,
    );
    expect(jobPrompt(issue, "2026-12-18", true)).toContain("skills/<name>/SKILL.md");
    expect(buildJobArgs(issue, "d", 1).join(" ")).not.toContain("decide");
    expect(p).toMatch(/nothing of the factory may be visible/);
    // In claude -p the process exits with the Lead's turn: background sub-agents would be lost (lesson 43).
    expect(p).toContain("The job ends when you end your turn");
    expect(p).toMatch(/foreground, or wait for every background one to finish/);
    expect(p).toContain("never end your turn with work in flight");
    expect(p).not.toContain(RESUME_NOTE);
    expect(jobPrompt(issue, "2026-12-18", false, undefined, undefined, true)).toContain(RESUME_NOTE);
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

describe("completion check", () => {
  it("accepts the final pull request, flags a missing one for a retry and a failed lookup without one", () => {
    expect(completionCheck(42, () => "https://github.com/o/r/pull/7")).toEqual({
      pullRequest: "https://github.com/o/r/pull/7",
      retry: false,
    });
    const missing = completionCheck(42, () => undefined);
    expect(missing).toMatchObject({ retry: true });
    expect(missing.reason).toContain("closes #42");
    const broken = completionCheck(42, () => {
      throw new Error("gh api failed");
    });
    expect(broken).toMatchObject({ retry: false });
    expect(broken.reason).toContain("gh api failed");
  });

  it("knows the closing keywords in any case, and only for this issue", () => {
    for (const body of [
      "Closes #42",
      "closes #42.",
      "CLOSED #42",
      "Fixes #42",
      "fix #42",
      "Resolves: #42",
      "x\nresolved #42",
    ])
      expect(closesIssue(body, 42), body).toBe(true);
    for (const body of ["Closes #420", "Refs #42", "Closes #4", "", null])
      expect(closesIssue(body, 42)).toBe(false);
  });

  it("maps every status to its exit code", () => {
    expect(jobExitCode("done")).toBe(0);
    expect(jobExitCode("paused")).toBe(5);
    expect(jobExitCode("incomplete")).toBe(7);
    expect(jobExitCode("failed")).toBe(1);
    expect(jobExitCode("budget_exceeded")).toBe(1);
    expect(jobExitCode("refused_daily_cap")).toBe(1);
    expect(jobExitCode("refused_plan_usage")).toBe(1);
  });
});

describe("runJob", () => {
  it("removes helper compose projects started during the run, also when the run throws", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const own = { Name: "app", ConfigFiles: `${root}/docker-compose.yml` };
    const unrelated = { Name: "other", ConfigFiles: "/elsewhere/compose.yaml" };
    const helper = {
      Name: "wt-review-3",
      ConfigFiles: `${root}/.claude/worktrees/wt-review-3/docker-compose.yml`,
    };
    let projects = [own, unrelated];
    const down: string[] = [];
    const d = deps([]);
    d.docker = { list: () => projects, down: (n) => down.push(n) };
    d.claude = () => {
      projects = [own, unrelated, helper, { Name: "late", ConfigFiles: "/elsewhere/late.yaml" }];
      return result({ subtype: "success", is_error: false, total_cost_usd: 1 });
    };
    const r = runJob(at(root), issue, budgets, d);
    expect(down).toEqual(["wt-review-3"]);
    expect(r.composeRemoved).toEqual(["wt-review-3"]);
    expect(d.log.join("\n")).toContain("removed leftover containers: wt-review-3");

    projects = [own];
    down.length = 0;
    d.claude = () => {
      projects = [own, helper];
      throw new Error("claude crashed");
    };
    expect(() => runJob(at(root), issue, budgets, d)).toThrow("claude crashed");
    expect(down).toEqual(["wt-review-3"]);
  });

  it("warns when the main checkout is left off the default branch or dirty, and changes nothing", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const d = deps([result({ subtype: "success", is_error: false, total_cost_usd: 1, result: "Done." })]);
    d.checkout = () => ({ branch: "42-export", defaultBranch: "main", porcelain: "?? draft.md\n" });
    const r = runJob(at(root), issue, budgets, d);
    expect(r.summary).toMatch(/^⚠️ The main checkout is on branch 42-export, not main and has 1 uncommitted/);
    expect(r.summary).toContain("Done.");
    expect(d.log.join("\n")).toContain("⚠️ The main checkout is on branch 42-export");

    const clean = deps([result({ subtype: "success", is_error: false, total_cost_usd: 1, result: "Done." })]);
    clean.checkout = () => ({ branch: "main", defaultBranch: "main", porcelain: "" });
    expect(runJob(at(root), issue, budgets, clean).summary).toBe("Done.");
  });

  it("calls a clean end without the final pull request incomplete and resumes it within the retries", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const ok = result({
      subtype: "success",
      is_error: false,
      total_cost_usd: 1,
      result: "Fix round running.",
    });
    const d = deps([ok, ok]);
    const prompts: string[] = [];
    const inner = d.claude;
    d.claude = (args, env, logFile) => {
      prompts.push(args[args.indexOf("-p") + 1]!);
      return inner(args, env, logFile);
    };
    const found = [undefined, "https://github.com/o/r/pull/9"];
    d.findPullRequest = () => found.shift();
    const r = runJob(at(root), issue, budgets, d);
    expect(r).toMatchObject({ status: "done", attempts: 2, pullRequest: "https://github.com/o/r/pull/9" });
    expect(prompts[0]).not.toContain(RESUME_NOTE);
    expect(prompts[1]).toContain(RESUME_NOTE);
  });

  it("ends incomplete when the retries run out, records it and tells the owner why", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const ok = result({ subtype: "success", is_error: false, total_cost_usd: 1 });
    const d = deps([ok, ok]);
    d.findPullRequest = () => undefined;
    const r = runJob(at(root), issue, budgets, d);
    expect(r).toMatchObject({ status: "incomplete", attempts: 2 });
    expect(r.pullRequest).toBeUndefined();
    expect(d.log.join("\n")).toMatch(/Incomplete after 2 attempt\(s\): the run ended without a pull request/);
    expect(readLedger(join(root, "home")).map((e) => e.status)).toEqual(["incomplete"]);
  });

  it("does not retry when the lookup itself fails", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const d = deps([result({ subtype: "success", is_error: false, total_cost_usd: 1 })]);
    d.findPullRequest = () => {
      throw new Error("gh api failed");
    };
    expect(runJob(at(root), issue, budgets, d)).toMatchObject({ status: "incomplete", attempts: 1 });
  });

  it("leaves a paused job alone: no pull request is expected", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const d = deps([]);
    let looked = 0;
    d.findPullRequest = () => {
      looked++;
      return undefined;
    };
    d.claude = () => {
      mkdirSync(join(root, "home", "state"), { recursive: true });
      writeFileSync(pauseMarker(join(root, "home")), "{}\n");
      return result({ subtype: "success", is_error: false, total_cost_usd: 1 });
    };
    expect(runJob(at(root), issue, budgets, d)).toMatchObject({ status: "paused", attempts: 1 });
    expect(looked).toBe(0);
  });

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

  it("has only the job's cap when there is no daily one", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const done = () => deps([result({ subtype: "success", is_error: false, total_cost_usd: 8 })]);
    runJob(at(root), issue, { ...budgets, daily_max_usd: null }, done());
    const d = done();
    runJob(at(root), { ...issue, number: 43 }, { ...budgets, daily_max_usd: null }, d);
    expect(d.budgetsSeen).toEqual(["5.00"]);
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

  it("does not start while the plan is nearly used up, and says when it resets", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const d = deps([]);
    d.planLimits = (max) => (max === 90 ? [{ label: "Current session", percent: 93, resets: "4pm" }] : []);
    expect(runJob(at(root), issue, budgets, d)).toMatchObject({ status: "refused_plan_usage", attempts: 0 });
    expect(d.budgetsSeen).toEqual([]);
    expect(d.log.join("\n")).toContain("Current session 93% used, resets 4pm");
  });

  it("holds back the caps of jobs still running in the same home", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const running = join(root, "home", "runs", "41-1");
    mkdirSync(running, { recursive: true });
    // Another live process (this test's parent) with a $6 cap: of the $8 day, $2 are left.
    const marker = { pid: process.ppid, issue: 41, startedAt: "2026-12-18T08:00:00Z", capUsd: 6, attempt: 1 };
    writeFileSync(join(running, RUN_MARKER), JSON.stringify(marker));
    const d = deps([result({ subtype: "success", is_error: false, total_cost_usd: 1 })]);
    runJob(at(root), issue, budgets, d);
    expect(d.budgetsSeen).toEqual(["2.00"]);

    writeFileSync(join(running, RUN_MARKER), JSON.stringify({ ...marker, capUsd: 8 }));
    const r = runJob(at(root), { ...issue, number: 43 }, budgets, deps([]));
    expect(r.summary).toMatch(/\$8\.00 held by running jobs/);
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

  it("starts the project's orchestrator through its adapter, with the Lead inlined and guards in the home", () => {
    const root = mkdtempSync(join(tmpdir(), "job-"));
    const plugin = join(root, "factory");
    mkdirSync(join(plugin, ".claude", "agents"), { recursive: true });
    writeFileSync(
      join(plugin, ".claude", "agents", "lead.md"),
      "---\nname: lead\n---\nPlan, then delegate.\n",
    );
    const seen: { bin?: string; args: string[]; env: Record<string, string> }[] = [];
    const codexDone = [
      { type: "item.completed", item: { type: "agent_message", text: "Opened the pull request." } },
      { type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 10 } },
    ]
      .map((e) => JSON.stringify(e))
      .join("\n");
    const d = {
      ...deps([]),
      claude: (args: string[], env: Record<string, string>, _log: string, bin?: string) => {
        seen.push({ bin, args, env });
        return codexDone;
      },
    };
    const place = { ...at(root), pluginDir: plugin, orchestrator: { name: "codex" as const } };
    const r = runJob(place, issue, budgets, d, ["Bash(npm install *)"]);
    expect(r).toMatchObject({ status: "done", attempts: 1, summary: "Opened the pull request." });
    const run = seen[0]!;
    expect(run.bin).toBe("codex");
    expect(run.args.slice(0, 2)).toEqual(["exec", "--json"]);
    expect(run.args).toEqual(expect.arrayContaining(["-C", root, "--add-dir", join(root, "home")]));
    const prompt = run.args.at(-1)!;
    expect(prompt).toContain("Plan, then delegate.");
    expect(prompt).toContain(`following ${join(plugin, ".claude", "agents")}/<role>.md`);
    expect(prompt).toContain("Closes #42");
    expect(prompt).not.toContain("EVAL RUN");
    expect(run.env.FACTORY_HEADLESS).toBe("1");
    // The git guard goes into the run folder in the home, never into the project checkout.
    expect(run.env.PATH!.split(":")[0]).toContain(join(root, "home"));
    expect(existsSync(join(root, ".factory"))).toBe(false);
    // Claude stays the default: no bin, Claude's arguments.
    const c: (string | undefined)[] = [];
    runJob(at(mkdtempSync(join(tmpdir(), "job-"))), issue, budgets, {
      ...deps([result({ subtype: "success", is_error: false, result: "Done." })]),
      claude: (args, _e, _l, bin) => (c.push(bin, args[0]), result({ subtype: "success", is_error: false })),
    });
    expect(c).toEqual([undefined, "-p"]);
  });
});

describe("acceptance criteria (#208)", () => {
  const withBoxes = { ...issue, body: "Do it.\n- [ ] CSV export\n- [ ] Escapes quotes" };
  const done = () => result({ subtype: "success", is_error: false, total_cost_usd: 1 });

  it("asks the Lead for criteria.json only when the issue has open checkboxes", () => {
    expect(jobPrompt(withBoxes, "d", false, "/h")).toContain("/h/jobs/42/criteria.json");
    expect(jobPrompt(issue, "d", false, "/h")).not.toContain("criteria.json");
  });

  it("ticks met criteria, comments on unmet ones and lists them in the summary", () => {
    const root = mkdtempSync(join(tmpdir(), "job-crit-"));
    const notes = join(root, "home", "jobs", "42");
    mkdirSync(notes, { recursive: true });
    writeFileSync(
      join(notes, "criteria.json"),
      JSON.stringify([
        { n: 1, met: true, evidence: "export.test.ts" },
        { n: 2, met: false, evidence: "newlines not handled" },
      ]),
    );
    const updates: [number, string, string | undefined][] = [];
    const d = deps([done()]);
    d.updateIssue = (n, body, comment) => updates.push([n, body, comment]);
    const r = runJob(at(root), withBoxes, budgets, d);
    expect(r.status).toBe("done");
    expect(updates).toEqual([
      [
        42,
        "Do it.\n- [x] CSV export\n- [ ] Escapes quotes",
        "Not met yet:\n- Escapes quotes: newlines not handled",
      ],
    ]);
    expect(r.summary).toContain("Not met: 2. Escapes quotes (newlines not handled)");
    expect(updates[0]?.[2]).not.toMatch(/factory|lead|job/i);
  });

  it("reports a missing criteria.json and keeps the job done when the update fails", () => {
    const root = mkdtempSync(join(tmpdir(), "job-crit-"));
    const d = deps([done()]);
    d.updateIssue = () => {
      throw new Error("gh down");
    };
    const r = runJob(at(root), withBoxes, budgets, d);
    expect(r.status).toBe("done");
    expect(r.summary).toContain("Acceptance criteria not reported (no criteria.json): 2 left unticked.");
  });
  it("passes only the project's library agents and names them in the prompt", () => {
    const args = buildJobArgs(issue, "d", 1, "factory:lead", [], false, {
      home: "/h",
      agents: { file: "/h/jobs/7/agents.json", names: ["security"] },
    });
    expect(args.slice(args.indexOf("--agents"), args.indexOf("--agents") + 2)).toEqual([
      "--agents",
      "/h/jobs/7/agents.json",
    ]);
    expect(args[1]).toContain("Library agents active in this project (call them by these names): security.");
    expect(buildJobArgs(issue, "d", 1)).not.toContain("--agents");
  });
});

describe("trustedAuthor", () => {
  it("lets only the owner, members and collaborators start a job", () => {
    expect(["OWNER", "MEMBER", "COLLABORATOR"].every(trustedAuthor)).toBe(true);
    expect(["CONTRIBUTOR", "NONE", "FIRST_TIMER", undefined].some(trustedAuthor)).toBe(false);
  });
});

describe("readLedger", () => {
  it("names the file and line of a broken entry instead of dropping its spend", () => {
    const home = mkdtempSync(join(tmpdir(), "ledger-"));
    mkdirSync(join(home, "runs"));
    writeFileSync(join(home, "runs", "ledger.jsonl"), '{"issue":1}\n{"issue":2,"cost\n');
    expect(() => readLedger(home)).toThrow(/ledger\.jsonl:2 is not valid JSON/);
  });
});

describe("a usage limit of the subscription", () => {
  const T = "2026-12-18T10:00:00Z";
  const RESET = Date.parse("2026-12-18T14:00:00Z") / 1000;
  const limited = (cost: number) =>
    [
      JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: RESET } }),
      JSON.stringify({ type: "assistant", error: "rate_limit" }),
      result({ subtype: "success", is_error: true, total_cost_usd: cost, result: "You've hit your limit" }),
    ].join("\n");
  const failed = (cost: number) =>
    result({ subtype: "error_during_execution", is_error: true, total_cost_usd: cost });
  const done = (cost: number) => result({ subtype: "success", is_error: false, total_cost_usd: cost });
  const waits = { options: ["--no-accept"] };
  const setUp = (outputs: string[]) => {
    const root = mkdtempSync(join(tmpdir(), "limit-"));
    const log: string[] = [];
    const prompts: string[] = [];
    const start = (over: Partial<JobDeps> = {}) => {
      const d = deps(outputs, log);
      const claude: JobDeps["claude"] = (args, ...rest) => (prompts.push(args[1]!), d.claude(args, ...rest));
      return { ...runJob(at(root), issue, budgets, { ...d, claude, waits, ...over }), caps: d.budgetsSeen };
    };
    return { home: join(root, "home"), log, prompts, start };
  };

  it("stops the job in the middle and goes on later: no retry used, same budget, told once each", () => {
    const { home, log, prompts, start } = setUp([failed(1), limited(1), done(1)]);
    expect(start()).toMatchObject({
      status: "waiting_usage",
      attempts: 1,
      costUsd: 2,
      caps: ["5.00", "4.00"],
    });
    expect(readWaiting(home, 42)).toMatchObject({
      until: "2026-12-18T14:02:00.000Z",
      started: true,
      attempts: 1,
      spentUsd: 2,
      options: ["--no-accept"],
    });
    expect(log).toHaveLength(1);
    expect(log[0]).toContain("goes on by itself");

    expect(start()).toMatchObject({ status: "done", attempts: 2, costUsd: 1, caps: ["3.00"] });
    expect(readWaiting(home, 42)).toBeUndefined();
    expect(prompts[2]).toContain(RESUME_NOTE);
    expect(log.filter((l) => l.includes("goes on: the usage limit has reset"))).toHaveLength(1);
    expect(spentOn(readLedger(home), "2026-12-18")).toBe(3);
  });

  it("goes on the same way in the queue, without a waiting process, also when one waited before", () => {
    const { home, log, prompts, start } = setUp([failed(1), limited(1), done(1)]);
    const inQueue = { waits: { options: [], queue: 3 } };
    start(inQueue);
    const wait = readWaiting(home, 42)!;
    expect(wait).toMatchObject({ queue: 3, started: true, attempts: 1, spentUsd: 2 });
    writeWaiting(home, { ...wait, queue: undefined, pid: 7, seen: T, failedStarts: 4 });
    const full = [{ label: "session", percent: 100 }];
    start({ ...inQueue, planLimits: () => full });
    const again = readWaiting(home, 42)!;
    expect(again).toMatchObject({ queue: 3, started: true, attempts: 1, spentUsd: 2 });
    expect([again.pid, again.failedStarts]).toEqual([undefined, undefined]);
    expect(log).toHaveLength(1);
    expect(start(inQueue)).toMatchObject({ status: "done", attempts: 2, caps: ["3.00"] });
    expect(prompts[2]).toContain(RESUME_NOTE);
    expect(log.filter((l) => l.includes("goes on: the usage limit has reset"))).toHaveLength(1);
  });

  it("still ends as failed when the retries are used up after the wait", () => {
    const { start } = setUp([failed(0), limited(0), failed(0), done(0)]);
    start();
    expect(start()).toMatchObject({ status: "failed", attempts: 2 });
  });

  it("ends the job when the limit is still there after three guessed waits, with one message for the wait", () => {
    const blind = result({
      subtype: "success",
      is_error: true,
      total_cost_usd: 0,
      result: "5-hour limit reached",
    });
    const { home, log, start } = setUp(Array.from({ length: 5 }, () => blind));
    for (let i = 0; i < 3; i++) expect(start()).toMatchObject({ status: "waiting_usage" });
    expect(log).toHaveLength(1);
    expect(start()).toMatchObject({ status: "failed", attempts: 2 });
    expect(readWaiting(home, 42)).toBeUndefined();
    expect(log).toHaveLength(2);
    expect(log[1]).toContain("Failed after 2");
  });

  it("keeps a refused job waiting and says so only once", () => {
    const { home, log, prompts, start } = setUp([done(1)]);
    const planLimits = () => [{ label: "Current session", percent: 100, resets: "in a while" }];
    for (let i = 0; i < 3; i++) expect(start({ planLimits })).toMatchObject({ status: "refused_plan_usage" });
    expect(log).toHaveLength(1);
    expect(log[0]).toContain("It starts by itself after the reset");
    expect(readWaiting(home, 42)).toMatchObject({ until: "2026-12-18T10:30:00.000Z", started: false });
    expect(start()).toMatchObject({ status: "done", attempts: 1 });
    expect(prompts[0]).not.toContain(RESUME_NOTE);
  });

  it("keeps the daily cap: a waiting job goes on the next day", () => {
    const { home, log, start } = setUp([]);
    writeWaiting(home, { issue: 42, root: "/p", until: T, started: true, attempts: 0, spentUsd: 1, pid: 7 });
    mkdirSync(join(home, "runs"), { recursive: true });
    writeFileSync(
      join(home, "runs", "ledger.jsonl"),
      JSON.stringify({ day: "2026-12-18", issue: 1, costUsd: 8, status: "done" }) + "\n",
    );
    expect(start()).toMatchObject({ status: "refused_daily_cap" });
    expect(readWaiting(home, 42)).toMatchObject({ until: "2026-12-19T00:01:00.000Z", spentUsd: 1, pid: 7 });
    expect(log).toEqual([]);
  });

  it("stops at the job budget across the wait", () => {
    const { home, start } = setUp([]);
    writeWaiting(home, { issue: 42, root: "/p", until: T, started: true, attempts: 0, spentUsd: 5 });
    expect(start()).toMatchObject({ status: "budget_exceeded", costUsd: 0, caps: [] });
  });

  it("does not wait where nothing could start it again", () => {
    const { home, start } = setUp([limited(0), limited(0)]);
    expect(start({ waits: undefined })).toMatchObject({ status: "failed", attempts: 2 });
    expect(readWaiting(home, 42)).toBeUndefined();
  });
});
