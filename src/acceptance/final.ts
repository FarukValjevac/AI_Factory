// Final acceptance of a finished job, without an operator session (#254): the job's pull request is checked again
// on a fresh copy (the project's check command, the hidden scenarios its change touches, the acceptance criteria
// the job reported), and the owner gets one merge card with that evidence. Merging stays the owner's decision:
// a card when the policy says `ask`; otherwise only a run where everything passed merges on its own.
import type { Card } from "../decisions/card.js";
import type { CriteriaOutcome } from "../jobs/criteria.js";
import { copyCommittedTree, runShell, type RunCheck } from "../selfcheck/selfcheck.js";
import { changedFiles, runAcceptance, type Acceptance } from "./acceptance.js";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface FinalOptions {
  root: string;
  /** Commit of the pull request's head, fetched into the checkout. */
  sha: string;
  /** Ref of the default branch the change is compared with, e.g. origin/main. */
  base: string;
  link: string[];
  /** The project's check command (activation.yml jobs.final_check); absent: tests are skipped. */
  check?: string;
  checkTimeoutSeconds?: number;
  /** The hidden scenarios, when the project has them. */
  holdout?: { dir: string; cfg: Acceptance };
  /** What the job reported about the issue's checkboxes (#208), and how many there are. */
  criteria: CriteriaOutcome & { total: number; alreadyTicked: number };
  run?: RunCheck;
  /** Where the evidence goes (the job's run folder in the home): the test log and final-acceptance.json. */
  evidenceDir?: string;
  /** The job's criteria report (criteria.json), named as the criteria's evidence. */
  criteriaFile?: string;
}

export interface FinalReport {
  sha: string;
  passed: boolean;
  tests: { status: "pass" | "fail" | "skipped"; ms?: number; evidence?: string };
  hidden: {
    status: "pass" | "fail" | "none" | "not_configured";
    ran: number;
    failed: string[];
    evidence?: string;
  };
  criteria: { met: number; total: number; open: string[]; evidence?: string };
  /** The full report, written next to the test log. */
  evidence?: string;
}

export function finalAcceptance(o: FinalOptions): FinalReport {
  const run = o.run ?? runShell;
  let tests: FinalReport["tests"] = { status: "skipped" };
  if (o.check) {
    const copy = copyCommittedTree(o.root, o.link, o.sha, "factory-final-");
    try {
      const r = run(copy, o.check, (o.checkTimeoutSeconds ?? 1800) * 1000);
      tests = { status: r.exitCode === 0 && !r.timedOut ? "pass" : "fail", ms: r.ms };
      if (o.evidenceDir) {
        mkdirSync(o.evidenceDir, { recursive: true });
        const log = join(o.evidenceDir, "final-check.log");
        writeFileSync(
          log,
          `$ ${o.check}\nexit ${r.exitCode}${r.timedOut ? " (timeout)" : ""}, ${r.ms} ms\n\n${r.tail}\n`,
        );
        tests.evidence = log;
      }
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  }
  let hidden: FinalReport["hidden"] = { status: "not_configured", ran: 0, failed: [] };
  if (o.holdout) {
    const a = runAcceptance(o.root, o.holdout.dir, o.holdout.cfg, {
      ref: o.sha,
      changed: changedFiles(o.root, o.base, o.sha),
      run: o.run,
    });
    hidden = {
      status: a.status,
      ran: a.ran.length,
      failed: a.ran.filter((s) => !s.passed).map((s) => s.id),
      evidence: a.evidence,
    };
  }
  const c = o.criteria;
  const open = [...c.unmet.map((u) => `${u.n}. ${u.text}`), ...c.unreported.map((u) => `${u.n}. ${u.text}`)];
  const criteria = { met: c.alreadyTicked + c.tick.length, total: c.total, open, evidence: o.criteriaFile };
  const passed = tests.status !== "fail" && hidden.status !== "fail" && open.length === 0;
  const report: FinalReport = { sha: o.sha, passed, tests, hidden, criteria };
  if (o.evidenceDir) {
    mkdirSync(o.evidenceDir, { recursive: true });
    report.evidence = join(o.evidenceDir, "final-acceptance.json");
    writeFileSync(report.evidence, JSON.stringify(report, null, 2) + "\n");
  }
  return report;
}

const secs = (ms?: number) => (ms === undefined ? "" : ` (${Math.round(ms / 1000)} s)`);

/** One line per check, phone-sized. */
export function evidenceLines(r: FinalReport): string[] {
  const testLine =
    r.tests.status === "skipped"
      ? "Tests on a fresh copy: skipped (no final_check set)"
      : `Tests on a fresh copy: ${r.tests.status}${secs(r.tests.ms)}`;
  const hiddenLine =
    r.hidden.status === "not_configured"
      ? "Hidden scenarios: none written yet"
      : r.hidden.status === "none"
        ? "Hidden scenarios: none touched by this change"
        : `Hidden scenarios: ${r.hidden.ran - r.hidden.failed.length}/${r.hidden.ran} pass${r.hidden.failed.length ? ` (failed: ${r.hidden.failed.join(", ")})` : ""}`;
  const critLine = r.criteria.total
    ? `Criteria: ${r.criteria.met}/${r.criteria.total} met${r.criteria.open.length ? `; open: ${r.criteria.open.join("; ")}` : ""}`
    : "Criteria: the issue has none";
  return [testLine, hiddenLine, critLine];
}

/** The one merge card per finished job. */
export function mergeCard(
  issue: { number: number; title: string },
  pr: { number: number; url: string },
  r: FinalReport,
  costUsd: number,
): Card {
  const title = `Merge #${pr.number} into main? ${issue.title}`.slice(0, 120);
  const context = [...evidenceLines(r), `Job cost: $${costUsd.toFixed(2)}`].join("\n").slice(0, 400);
  return {
    id: `merge-${issue.number}-${pr.number}`,
    event: "merge_to_main",
    title,
    context,
    options: [
      { label: "Merge", detail: "Squash-merge into main and delete the branch" },
      { label: "Not yet", detail: "Leave the pull request open" },
    ],
    recommended: r.passed ? 0 : 1,
    links: [{ label: `Pull request #${pr.number}`, url: pr.url }],
  };
}
