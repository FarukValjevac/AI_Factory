// Collects the week's failures for the Agent Coach: failed eval tasks, red CI runs, review blockers and
// owner overrides. Each gets a stable id that the Coach's pull requests cite (`Failure: <id>`).
import { existsSync, globSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export type FailureSource = "eval" | "ci" | "review" | "override";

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

export function ciFailures(runs: WorkflowRun[]): Failure[] {
  return runs
    .filter((r) => r.conclusion === "failure" || r.conclusion === "timed_out")
    .map((r) => ({
      id: `ci:${r.id}`,
      source: "ci" as const,
      summary: `${r.name} ${r.conclusion} on ${r.head_branch}`,
      ref: r.html_url,
    }));
}

/** Blocker and major findings of reviews that asked for changes. */
export function reviewFailures(root: string, recent: Recent): Failure[] {
  const out: Failure[] = [];
  for (const file of globSync(".factory/jobs/*/review-*.md", { cwd: root }).sort()) {
    if (!recent(file)) continue;
    const text = readFileSync(join(root, file), "utf8");
    if (!/^changes-requested\s*$/m.test(text)) continue;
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

/** Decisions where the owner did not take the factory's recommendation, or asked to discuss. */
export function overrideFailures(root: string, recent: Recent): Failure[] {
  const out: Failure[] = [];
  for (const file of globSync("docs/decisions/*.md", { cwd: root }).sort()) {
    if (!recent(file)) continue;
    const text = readFileSync(join(root, file), "utf8");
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

/** Ids cited by a pull request body as `Failure: <id>` lines. */
export function citedFailures(body: string): string[] {
  return [...body.matchAll(/^Failure: (\S+)/gm)].map((m) => m[1] as string);
}
