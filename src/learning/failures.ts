// Collects the week's failures for the Agent Coach: failed eval tasks, red CI runs, review blockers and
// owner overrides. Each gets a stable id that the Coach's pull requests cite (`Failure: <id>`).
import { existsSync, globSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export type FailureSource = "eval" | "ci" | "review" | "override" | "use";

export interface Failure {
  id: string;
  source: FailureSource;
  summary: string;
  /** Where to look: a repo path or a URL. */
  ref: string;
}

/** Is this repo path recent enough to count (e.g. changed in a commit of the last 7 days)? */
export type Recent = (path: string) => boolean;

export function evalFailures(root: string, recent: Recent): Failure[] {
  const results = join(root, "evals", "results");
  if (!existsSync(results)) return [];
  const out: Failure[] = [];
  for (const run of readdirSync(results).sort()) {
    const card = `evals/results/${run}/scorecard.json`;
    if (run === "ablations" || !existsSync(join(root, card)) || !recent(card)) continue;
    const { failures = [] } = JSON.parse(readFileSync(join(root, card), "utf8")) as { failures?: string[] };
    for (const task of failures) {
      const file = `evals/results/${run}/${task}.json`;
      let detail = "failed";
      if (existsSync(join(root, file))) {
        const r = JSON.parse(readFileSync(join(root, file), "utf8")) as {
          checks?: { command: string; ok: boolean }[];
          usage?: { ok?: boolean; subtype?: string };
        };
        const bad = (r.checks ?? []).filter((c) => !c.ok).map((c) => c.command);
        detail = bad.length
          ? `failed checks: ${bad.join(", ")}`
          : `run ended: ${r.usage?.subtype ?? "unknown"}`;
      }
      out.push({ id: `eval:${run}/${task}`, source: "eval", summary: `${task}: ${detail}`, ref: file });
    }
  }
  return out;
}

export interface WorkflowRun {
  id: number;
  name: string;
  head_branch: string;
  html_url: string;
  conclusion: string | null;
}

/**
 * Failed or timed-out CI runs. `neverStarted` says whether none of a run's jobs ran a step (GitHub refused to
 * start them, e.g. an Actions limit or billing problem): those are no failure of the code or the agents.
 */
export function ciFailures(
  runs: WorkflowRun[],
  neverStarted: (runId: number) => boolean = () => false,
): Failure[] {
  return runs
    .filter((r) => r.conclusion === "failure" || r.conclusion === "timed_out")
    .filter((r) => !neverStarted(r.id))
    .map((r) => ({
      id: `ci:${r.id}`,
      source: "ci" as const,
      summary: `${r.name} ${r.conclusion} on ${r.head_branch}`,
      ref: r.html_url,
    }));
}

/** Blocker and major findings of reviews that asked for changes, from the job notes in a factory home. */
export function reviewFailures(home: string, recent: Recent): Failure[] {
  const out: Failure[] = [];
  for (const file of globSync("jobs/*/review-*.md", { cwd: home }).sort()) {
    if (!recent(file)) continue;
    const text = readFileSync(join(home, file), "utf8");
    const findings = text
      .split("\n")
      .filter((l) => /^\|\s*(blocker|major)\s*\|/.test(l))
      .map((l) =>
        l
          .split("|")
          .map((c) => c.trim())
          .filter(Boolean)
          .join(" · "),
      );
    // A later round turns the verdict to approve and keeps what was found.
    if (!findings.length && !/^changes-requested\s*$/m.test(text)) continue;
    const job = basename(dirname(file));
    out.push({
      id: `review:${job}/${basename(file, ".md")}`,
      source: "review",
      summary: findings.length ? findings.join("; ") : "changes requested",
      ref: file,
    });
  }
  return out;
}

/** Decisions in a factory home's log where the owner did not take the recommendation, or asked to discuss. */
export function overrideFailures(home: string, recent: Recent): Failure[] {
  const out: Failure[] = [];
  for (const file of globSync("decision-log/*.md", { cwd: home }).sort()) {
    if (!recent(file)) continue;
    const text = readFileSync(join(home, file), "utf8");
    const outcome = text.match(/^- Outcome: (.+)$/m)?.[1] ?? "";
    const overridden =
      (outcome.startsWith("Chose") && !outcome.includes("(the recommendation)")) ||
      outcome.startsWith("Asked to discuss");
    if (!overridden) continue;
    const title = text.match(/^# (.+)$/m)?.[1] ?? basename(file);
    out.push({
      id: `override:${basename(file, ".md")}`,
      source: "override",
      summary: `${title}: ${outcome}`,
      ref: file,
    });
  }
  return out;
}

/** Open issues that reported a problem from using the factory in projects (src/learning/friction.ts). */
export const useFailures = (issues: { number: number; title: string; html_url: string }[]): Failure[] =>
  issues.map((i) => ({
    id: `use:${i.number}`,
    source: "use",
    summary: `${i.title} (issue #${i.number} is open for it: fix it there)`,
    ref: i.html_url,
  }));
