// A weekly self-improvement run: one headless Claude Code agent reads its input file, opens pull requests
// (labelled with its role), never merges. Afterwards the code checks the PRs and sends the owner a digest.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DECISION_WAIT_MS, JOB_ALLOWED_TOOLS } from "../jobs/job.js";
import { parseClaudeOutput } from "../evals/run.js";

export type WeeklyRole = "coach" | "gardener";

interface RoleSpec {
  title: string;
  /** What one input item is called in the digest. */
  noun: string;
  /** PR bodies cite the items they act on as `<cite>: <id>`. */
  cite: string;
  /** Most PRs one run may open. */
  maxPullRequests: number;
  /** Skip the run when a PR with the role's label was opened in the last week. */
  oncePerWeek: boolean;
}

export const ROLES: Record<WeeklyRole, RoleSpec> = {
  coach: { title: "Agent Coach", noun: "failure", cite: "Failure", maxPullRequests: 3, oncePerWeek: false },
  gardener: {
    title: "Context Gardener",
    noun: "finding",
    cite: "Evidence",
    maxPullRequests: 1,
    oncePerWeek: true,
  },
};

export { DECISION_WAIT_MS } from "../jobs/job.js";

// The weekly roles open pull requests and never merge: drop the job's merge permission.
export const WEEKLY_ALLOWED_TOOLS = [
  ...JOB_ALLOWED_TOOLS.filter((t) => !t.startsWith("Bash(gh pr merge")),
  "Bash(gh issue create *)",
  "Bash(gh run view *)",
];

export interface WeeklyItem {
  id: string;
  summary: string;
}

export interface PullRequest {
  number: number;
  html_url: string;
  title: string;
  body: string | null;
}

export interface WeeklyDeps {
  claude: (args: string[], env: Record<string, string>) => string;
  /** Pull requests carrying the label, opened at or after `since` (ISO time). */
  pullRequests: (label: string, since: string) => PullRequest[];
  notify: (event: string, text: string) => void;
  now: () => Date;
}

export interface WeeklyResult {
  role: WeeklyRole;
  status: "done" | "skipped" | "failed";
  costUsd: number;
  pullRequests: string[];
  /** PRs that cite no item from this run's input. */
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

/** Ids a pull request body cites as `<keyword>: <id>` lines. */
export function citedIds(body: string, keyword: string): string[] {
  return [...body.matchAll(new RegExp(`^${keyword}: (\\S+)`, "gm"))].map((m) => m[1] as string);
}

/** PRs that cite no item of this run's input. */
export function uncitedPullRequests(prs: PullRequest[], items: WeeklyItem[], keyword: string): PullRequest[] {
  const known = new Set(items.map((f) => f.id));
  return prs.filter((pr) => !citedIds(pr.body ?? "", keyword).some((id) => known.has(id)));
}

export interface DigestInput {
  items: (WeeklyItem & { source?: string; kind?: string })[];
  prs: PullRequest[];
  uncited: PullRequest[];
  tooMany: boolean;
  ok: boolean;
}

export function digest(role: WeeklyRole, d: DigestInput): string {
  const spec = ROLES[role];
  const groups = d.items.reduce<Record<string, number>>((m, f) => {
    const k = f.source ?? f.kind ?? "other";
    return { ...m, [k]: (m[k] ?? 0) + 1 };
  }, {});
  const counts = Object.entries(groups)
    .map(([s, n]) => `${n} ${s}`)
    .join(", ");
  return [
    `${spec.title}: ${d.items.length ? `${d.items.length} ${spec.noun}(s) this week (${counts})` : `no ${spec.noun}s this week`}.`,
    d.prs.length
      ? `Pull requests:\n${d.prs.map((p) => `- ${p.title} ${p.html_url}`).join("\n")}`
      : "No pull requests.",
    ...(d.uncited.length
      ? [`Cite no ${spec.noun} (check them): ${d.uncited.map((p) => `#${p.number}`).join(", ")}`]
      : []),
    ...(d.tooMany ? [`More than ${spec.maxPullRequests} pull request(s) in one run.`] : []),
    ...(d.ok ? [] : ["The run did not finish cleanly; see the workflow log."]),
  ].join("\n");
}

export function runWeekly(
  root: string,
  role: WeeklyRole,
  items: WeeklyItem[],
  maxUsd: number,
  deps: WeeklyDeps,
): WeeklyResult {
  const spec = ROLES[role];
  const start = deps.now();
  if (spec.oncePerWeek) {
    const weekAgo = new Date(start.getTime() - 7 * 86_400_000).toISOString();
    const recent = deps.pullRequests(role, weekAgo);
    if (recent.length) {
      deps.notify(
        "run_finished",
        `${spec.title}: skipped, a ${role} pull request was already opened this week (${recent.map((p) => p.html_url).join(", ")}).`,
      );
      return {
        role,
        status: "skipped",
        costUsd: 0,
        pullRequests: recent.map((p) => p.html_url),
        uncited: [],
      };
    }
  }
  const dir = join(root, ".factory", "runs", "weekly", role);
  mkdirSync(dir, { recursive: true });
  const input = `.factory/runs/weekly/${role}/input.json`;
  writeFileSync(join(root, input), `${JSON.stringify(items, null, 2)}\n`);

  let costUsd = 0;
  let ok = true;
  if (items.length) {
    const prompt = weeklyPrompt(role, input, start.toISOString().slice(0, 10), items.length);
    const stdout = deps.claude(buildWeeklyArgs(role, prompt, maxUsd), {
      FACTORY_HEADLESS: "1",
      // A decision card waits up to the policy timeout (4 h); the agent sends it through Bash.
      BASH_MAX_TIMEOUT_MS: String(DECISION_WAIT_MS),
    });
    writeFileSync(join(dir, "run.jsonl"), stdout);
    const usage = parseClaudeOutput(stdout);
    costUsd = usage.costUsd;
    ok = usage.ok;
  }
  const prs = deps.pullRequests(role, start.toISOString());
  const uncited = uncitedPullRequests(prs, items, spec.cite);
  const tooMany = prs.length > spec.maxPullRequests;
  deps.notify("run_finished", digest(role, { items, prs, uncited, tooMany, ok }));
  return {
    role,
    status: ok && !uncited.length && !tooMany ? "done" : "failed",
    costUsd,
    pullRequests: prs.map((p) => p.html_url),
    uncited: uncited.map((p) => p.html_url),
  };
}
