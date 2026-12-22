// `factory audit` (#392): the checks, the model review and the ranked report of an existing codebase, written to a
// dated folder in the factory home. The CLI sends the findings card afterwards.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSelfcheck, selfcheck, selfcheckFile } from "../selfcheck/selfcheck.js";
import { checksSummary, runChecks, type CheckResult } from "./checks.js";
import { gitTree, review } from "./review.js";
import { checkFindings, isSecurity, rank, renderReport, type Visibility } from "./report.js";
import { home as homePaths } from "../projects/home.js";

export interface AuditOptions {
  root: string;
  home: string;
  repo: string | undefined;
  visibility: Visibility;
  /** Stop after the checks (`--no-review`). */
  noReview?: boolean;
  /** The review's token budget (`--budget`); the review's default when absent. */
  budgetTokens?: number;
}

export function runAudit(opts: AuditOptions) {
  const { root, home } = opts;
  const selfcheckResult = (): CheckResult => {
    try {
      const r = selfcheck(root, loadSelfcheck(home));
      const total = r.results.length;
      return {
        id: "selfcheck",
        area: "tests",
        status: r.escaped.length ? "fail" : "pass",
        detail: `${r.caught.length}/${total} planted defects caught${r.escaped.length ? `; escaped: ${r.escaped.join(", ")}` : ""}`,
      };
    } catch (e) {
      return { id: "selfcheck", area: "tests", status: "fail", detail: (e as Error).message };
    }
  };
  const dir = join(homePaths.audit(home), new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19));
  const report = runChecks(root, {
    repo: opts.repo,
    selfcheck: existsSync(selfcheckFile(home)) ? selfcheckResult : undefined,
  });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "checks.json"), JSON.stringify(report, null, 2) + "\n");
  const summary = { dir, commit: report.commit, ...checksSummary(report.checks) };
  if (opts.noReview) return { status: "checked" as const, ...summary };
  const rev = review(report, {
    ...gitTree(root, report.commit),
    budgetTokens: opts.budgetTokens,
    // Outside the project, so its own CLAUDE.md is not loaded: the model reads only the prompt.
    claude: (a) =>
      spawnSync("claude", a, { cwd: tmpdir(), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout ?? "",
  });
  writeFileSync(join(dir, "review.json"), JSON.stringify(rev, null, 2) + "\n");
  if (!rev.ok) return { status: "review_failed" as const, ...summary, error: rev.error, budget: rev.budget };
  const ranked = rank(checkFindings(report.checks), rev.findings);
  writeFileSync(join(dir, "findings.json"), JSON.stringify(ranked, null, 2) + "\n");
  const used = `${rev.budget.inputTokens} input and ${rev.budget.outputTokens} output tokens of a ${rev.budget.tokens}-token budget, ${rev.budget.costUsd.toFixed(2)} USD`;
  writeFileSync(
    join(dir, "report.md"),
    renderReport(ranked, { commit: report.commit, budget: used, visibility: opts.visibility }),
  );
  const reported = {
    ...summary,
    report: join(dir, "report.md"),
    findings: ranked.length,
    visibility: opts.visibility,
    security: ranked.filter(isSecurity).map((f) => f.n),
    budget: rev.budget,
  };
  return { status: "reported" as const, reported };
}
