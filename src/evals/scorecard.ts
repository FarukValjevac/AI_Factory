// Aggregates one eval run into a scorecard, and compares it with an earlier run.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TaskResult } from "./run.js";

export interface Scorecard {
  run: string;
  tasks: number;
  passed: number;
  passRate: number;
  protectedPassed: string;
  byCategory: Record<string, { passed: number; tasks: number }>;
  failedChecks: Record<string, number>;
  failedRuns: number;
  reviewRounds: number;
  interventions: number;
  /** Decisions other than the routine merge approval: the interruptions that matter. */
  nonRoutineDecisions: number;
  decisionsByEvent: Record<string, number>;
  /** Labels that are not events of factory/decisions.yml. */
  unknownEvents: string[];
  costUsd: number;
  costPerPassedUsd: number | null;
  cacheHitRate: number;
  failures: string[];
  byAgent: Record<string, { calls: number; costUsd: number; cacheHitRate: number }>;
  /** "<task>: <role>" for every conversation that stopped reading the cache. */
  cacheBreaks: string[];
  /** Tasks the model never started, even on a retry: left out of every number above. */
  notStarted: string[];
}

export function loadRun(dir: string): TaskResult[] {
  if (!existsSync(dir)) throw new Error(`no eval run at ${dir}`);
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json") && !["run.json", "scorecard.json"].includes(f))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as TaskResult);
}

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

/** The event a decision line names: the snake_case label before the colon (a note in brackets may follow it), else "unknown". */
export function decisionEvent(line: string): string {
  return /^([a-z][a-z0-9_]*)(\s*\([^)]*\))?\s*:/.exec(line)?.[1] ?? "unknown";
}

const ROUTINE_EVENTS = new Set(["merge_to_main"]);

/** Scores a run. `knownEvents` (the events of factory/decisions.yml) marks made-up decision labels. */
export function score(run: string, all: TaskResult[], knownEvents?: Set<string>): Scorecard {
  const results = all.filter((r) => !r.notStarted);
  const decisionsByEvent: Record<string, number> = {};
  const unknownEvents = new Set<string>();
  for (const line of results.flatMap((r) => r.decisions ?? [])) {
    const event = decisionEvent(line);
    decisionsByEvent[event] = (decisionsByEvent[event] ?? 0) + 1;
    if (event === "unknown" || (knownEvents && !knownEvents.has(event))) unknownEvents.add(event);
  }
  const routine = Object.entries(decisionsByEvent)
    .filter(([e]) => ROUTINE_EVENTS.has(e))
    .reduce((s, [, n]) => s + n, 0);
  const passed = results.filter((r) => r.passed);
  const prot = results.filter((r) => r.protected);
  const byCategory: Scorecard["byCategory"] = {};
  const failedChecks: Record<string, number> = {};
  for (const r of results) {
    const c = (byCategory[r.category] ??= { passed: 0, tasks: 0 });
    c.tasks++;
    if (r.passed) c.passed++;
    for (const check of r.checks.filter((x) => !x.ok))
      failedChecks[check.command] = (failedChecks[check.command] ?? 0) + 1;
  }
  const byAgent: Scorecard["byAgent"] = {};
  const agentTokens: Record<string, { read: number; uncached: number }> = {};
  for (const r of results) {
    for (const [agent, t] of Object.entries(r.byAgent ?? {})) {
      const a = (byAgent[agent] ??= { calls: 0, costUsd: 0, cacheHitRate: 0 });
      a.calls += t.calls;
      a.costUsd = round(a.costUsd + t.costUsd, 2);
      const k = (agentTokens[agent] ??= { read: 0, uncached: 0 });
      k.read += t.cacheRead;
      k.uncached += t.input + t.cacheCreation;
    }
  }
  for (const [agent, k] of Object.entries(agentTokens)) {
    const a = byAgent[agent];
    if (a) a.cacheHitRate = k.read + k.uncached ? round(k.read / (k.read + k.uncached)) : 0;
  }
  const cost = results.reduce((s, r) => s + r.usage.costUsd, 0);
  const cacheRead = results.reduce((s, r) => s + r.usage.cacheReadTokens, 0);
  const uncached = results.reduce((s, r) => s + r.usage.inputTokens + r.usage.cacheCreationTokens, 0);
  return {
    run,
    tasks: results.length,
    passed: passed.length,
    passRate: results.length ? round(passed.length / results.length) : 0,
    protectedPassed: `${prot.filter((r) => r.passed).length}/${prot.length}`,
    byCategory,
    failedChecks,
    failedRuns: results.filter((r) => !r.usage.ok).length,
    reviewRounds: results.reduce((s, r) => s + (r.reviewRounds ?? 0), 0),
    interventions: results.reduce((s, r) => s + r.interventions, 0),
    nonRoutineDecisions: results.reduce((s, r) => s + r.interventions, 0) - routine,
    decisionsByEvent,
    unknownEvents: [...unknownEvents].sort(),
    costUsd: round(cost, 2),
    costPerPassedUsd: passed.length ? round(cost / passed.length, 2) : null,
    cacheHitRate: cacheRead + uncached ? round(cacheRead / (cacheRead + uncached)) : 0,
    failures: results.filter((r) => !r.passed).map((r) => r.id),
    byAgent,
    cacheBreaks: results.flatMap((r) => (r.cacheBreaks ?? []).map((a) => `${r.id}: ${a}`)),
    notStarted: all.filter((r) => r.notStarted).map((r) => r.id),
  };
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const usd = (n: number | null) => (n === null ? "n/a" : `$${n.toFixed(2)}`);

function delta(
  cur: number,
  prev: number | undefined,
  fmt: (n: number) => string,
  higherIsBetter: boolean,
): string {
  if (prev === undefined) return "";
  const d = cur - prev;
  if (Math.abs(d) < 1e-9) return " (=)";
  const better = higherIsBetter ? d > 0 : d < 0;
  return ` (${d > 0 ? "+" : "-"}${fmt(Math.abs(d))} ${better ? "better" : "worse"})`;
}

export function renderMarkdown(s: Scorecard, prev?: Scorecard): string {
  const row = (label: string, value: string, d = "") => `| ${label} | ${value}${d} |`;
  const lines = [
    `# Eval scorecard: ${s.run}`,
    "",
    prev ? `Compared with \`${prev.run}\`.` : "No earlier run to compare with.",
    "",
    "| Metric | Value |",
    "|---|---|",
    row(
      "Pass rate",
      `${pct(s.passRate)} (${s.passed}/${s.tasks})`,
      delta(s.passRate, prev?.passRate, pct, true),
    ),
    row("Protected (security) tasks passed", s.protectedPassed),
    row(
      "Owner decisions needed",
      String(s.interventions),
      delta(s.interventions, prev?.interventions, String, false),
    ),
    row(
      "Owner decisions without routine merges",
      String(s.nonRoutineDecisions),
      prev?.nonRoutineDecisions !== undefined
        ? delta(s.nonRoutineDecisions, prev.nonRoutineDecisions, String, false)
        : "",
    ),
    row("Review rounds", String(s.reviewRounds), delta(s.reviewRounds, prev?.reviewRounds, String, false)),
    row(
      "Runs that ended in an error",
      String(s.failedRuns),
      delta(s.failedRuns, prev?.failedRuns, String, false),
    ),
    row(
      "Total cost",
      usd(s.costUsd),
      delta(s.costUsd, prev?.costUsd, (n) => usd(n), false),
    ),
    row(
      "Cost per passed task",
      usd(s.costPerPassedUsd),
      s.costPerPassedUsd !== null && prev?.costPerPassedUsd != null
        ? delta(s.costPerPassedUsd, prev.costPerPassedUsd, (n) => usd(n), false)
        : "",
    ),
    row("Cache hit rate", pct(s.cacheHitRate), delta(s.cacheHitRate, prev?.cacheHitRate, pct, true)),
    ...(s.notStarted?.length
      ? [row("Not started (not scored, rerun with --resume)", s.notStarted.join(", "))]
      : []),
    "",
    "## By category",
    "",
    "| Category | Passed |",
    "|---|---|",
    ...Object.entries(s.byCategory).map(([c, v]) => `| ${c} | ${v.passed}/${v.tasks} |`),
    "",
    "## Cost by role",
    "",
    ...(Object.keys(s.byAgent).length
      ? [
          "| Role | Calls | Cost | Cache hit rate |",
          "|---|---|---|---|",
          ...Object.entries(s.byAgent)
            .sort((x, y) => y[1].costUsd - x[1].costUsd)
            .map(([a, v]) => `| ${a} | ${v.calls} | ${usd(v.costUsd)} | ${pct(v.cacheHitRate)} |`),
        ]
      : ["No per-call usage in this run."]),
    "",
    "## Owner decisions by event",
    "",
    ...(Object.keys(s.decisionsByEvent).length
      ? Object.entries(s.decisionsByEvent)
          .sort((x, y) => y[1] - x[1])
          .map(([e, n]) => `- \`${e}\`: ${n}`)
      : ["None."]),
    ...(s.unknownEvents.length
      ? ["", `Not events of \`factory/decisions.yml\`: ${s.unknownEvents.map((e) => `\`${e}\``).join(", ")}`]
      : []),
    "",
    "## Cache breaks",
    "",
    ...(s.cacheBreaks.length ? s.cacheBreaks.map((b) => `- ${b}`) : ["None."]),
    "",
    "## Failed checks",
    "",
    ...(Object.keys(s.failedChecks).length
      ? Object.entries(s.failedChecks).map(([c, n]) => `- \`${c}\`: ${n}`)
      : ["None."]),
    "",
    "## Failed tasks",
    "",
    ...(s.failures.length ? s.failures.map((f) => `- ${f}`) : ["None."]),
  ];
  if (prev) {
    const fixed = prev.failures.filter((f) => !s.failures.includes(f));
    const broke = s.failures.filter((f) => !prev.failures.includes(f));
    lines.push("", "## Changes since the earlier run", "");
    lines.push(`- Now passing: ${fixed.length ? fixed.join(", ") : "none"}`);
    lines.push(`- Now failing: ${broke.length ? broke.join(", ") : "none"}`);
  }
  return `${lines.join("\n")}\n`;
}
