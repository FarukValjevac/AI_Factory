// A weekly self-improvement run: one headless Claude Code agent reads its input file, opens pull requests
// (labelled with its role), never merges. Afterwards the code checks the PRs and sends the owner a digest.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { JOB_ALLOWED_TOOLS } from "../jobs/job.js";
import { parseClaudeOutput } from "../evals/run.js";
import { citedFailures, type Failure } from "./failures.js";

export type WeeklyRole = "coach";

export const WEEKLY_ALLOWED_TOOLS = [...JOB_ALLOWED_TOOLS, "Bash(gh issue create *)", "Bash(gh run view *)"];

export interface PullRequest {
  number: number;
  html_url: string;
  title: string;
  body: string | null;
}

export interface WeeklyDeps {
  claude: (args: string[], env: Record<string, string>) => string;
  /** Pull requests carrying the role's label, opened at or after `since` (ISO time). */
  pullRequests: (label: string, since: string) => PullRequest[];
  notify: (event: string, text: string) => void;
  now: () => Date;
}

export interface WeeklyResult {
  role: WeeklyRole;
  status: "done" | "failed";
  costUsd: number;
  pullRequests: string[];
  /** PRs that cite no failure from this run's input. */
  uncited: string[];
}

export function weeklyPrompt(role: WeeklyRole, inputFile: string, day: string, items: number): string {
  return [
    `Weekly ${role} run. Date: ${day}.`,
    `Input: ${inputFile} (${items} item(s)).`,
    `Label every pull request you open \`${role}\` (gh pr create --label ${role}). Do not merge.`,
  ].join("\n");
}

export function buildWeeklyArgs(role: WeeklyRole, prompt: string, maxUsd: number): string[] {
  return [
    "-p",
    prompt,
    "--agent",
    role,
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--max-budget-usd",
    maxUsd.toFixed(2),
    "--permission-mode",
    "acceptEdits",
    "--allowedTools",
    ...WEEKLY_ALLOWED_TOOLS,
  ];
}

/** Every Coach PR must cite at least one failure it fixes, by an id from this run's input. */
export function uncitedPullRequests(prs: PullRequest[], failures: Failure[]): PullRequest[] {
  const known = new Set(failures.map((f) => f.id));
  return prs.filter((pr) => !citedFailures(pr.body ?? "").some((id) => known.has(id)));
}

export function coachDigest(
  failures: Failure[],
  prs: PullRequest[],
  uncited: PullRequest[],
  ok: boolean,
): string {
  const bySource = failures.reduce<Record<string, number>>(
    (m, f) => ({ ...m, [f.source]: (m[f.source] ?? 0) + 1 }),
    {},
  );
  const counts = Object.entries(bySource)
    .map(([s, n]) => `${n} ${s}`)
    .join(", ");
  return [
    `Agent Coach: ${failures.length ? `${failures.length} failure(s) this week (${counts})` : "no failures this week"}.`,
    prs.length
      ? `Pull requests:\n${prs.map((p) => `- ${p.title} ${p.html_url}`).join("\n")}`
      : "No pull requests.",
    ...(uncited.length
      ? [`Cite no failure (check them): ${uncited.map((p) => `#${p.number}`).join(", ")}`]
      : []),
    ...(ok ? [] : ["The run did not finish cleanly; see the workflow log."]),
  ].join("\n");
}

export function runCoach(root: string, failures: Failure[], maxUsd: number, deps: WeeklyDeps): WeeklyResult {
  const start = deps.now();
  const day = start.toISOString().slice(0, 10);
  const dir = join(root, ".factory", "runs", "weekly", "coach");
  mkdirSync(dir, { recursive: true });
  const input = ".factory/runs/weekly/coach/failures.json";
  writeFileSync(join(root, input), `${JSON.stringify(failures, null, 2)}\n`);

  let costUsd = 0;
  let ok = true;
  if (failures.length) {
    const stdout = deps.claude(
      buildWeeklyArgs("coach", weeklyPrompt("coach", input, day, failures.length), maxUsd),
      {
        FACTORY_HEADLESS: "1",
      },
    );
    writeFileSync(join(dir, "run.jsonl"), stdout);
    const usage = parseClaudeOutput(stdout);
    costUsd = usage.costUsd;
    ok = usage.ok;
  }
  const prs = deps.pullRequests("coach", start.toISOString());
  const uncited = uncitedPullRequests(prs, failures);
  deps.notify("run_finished", coachDigest(failures, prs, uncited, ok));
  return {
    role: "coach",
    status: ok && !uncited.length ? "done" : "failed",
    costUsd,
    pullRequests: prs.map((p) => p.html_url),
    uncited: uncited.map((p) => p.html_url),
  };
}
