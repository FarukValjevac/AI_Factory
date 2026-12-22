// `factory audit` (#392): the checks, the model review and the ranked report of an existing codebase, written to a
// dated folder in the factory home. The CLI sends the findings card afterwards.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSelfcheck, selfcheck, selfcheckFile } from "../selfcheck/selfcheck.js";
import { checksSummary, runChecks, type CheckResult } from "./checks.js";
import { gitTree, review } from "./review.js";
import { checkFindings, isSecurity, rank, renderReport, type Visibility } from "./report.js";
import { declinedBefore, verify } from "./verify.js";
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
  const tree = gitTree(root, report.commit);
  // Outside the project, so its own CLAUDE.md is not loaded: the model reads only the prompt.
  const claude = (args: string[]) =>
    spawnSync("claude", args, { cwd: tmpdir(), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout ?? "";
  const rev = review(report, { ...tree, budgetTokens: opts.budgetTokens, claude });
  writeFileSync(join(dir, "review.json"), JSON.stringify(rev, null, 2) + "\n");
  if (!rev.ok) return { status: "review_failed" as const, ...summary, error: rev.error, budget: rev.budget };
  const answers = homePaths.kickoff(home);
  const checked = verify(
    [
      ...checkFindings(report.checks).map((f) => ({ ...f, source: "check" as const })),
      ...rev.findings.map((f) => ({ ...f, source: "review" as const })),
    ],
    {
      claude,
      read: tree.read,
      answers: existsSync(answers) ? readFileSync(answers, "utf8") : "",
      declined: declinedBefore(homePaths.audit(home)),
    },
  );
  writeFileSync(join(dir, "verify.json"), JSON.stringify(checked, null, 2) + "\n");
  const budget = {
    inputTokens: rev.budget.inputTokens + checked.budget.inputTokens,
    outputTokens: rev.budget.outputTokens + checked.budget.outputTokens,
    costUsd: rev.budget.costUsd + checked.budget.costUsd,
  };
  const ranked = rank(checked.findings);
  writeFileSync(join(dir, "findings.json"), JSON.stringify(ranked, null, 2) + "\n");
  const used = `${budget.inputTokens} input and ${budget.outputTokens} output tokens, ${budget.costUsd.toFixed(2)} USD`;
  writeFileSync(
    join(dir, "report.md"),
    renderReport(ranked, {
      commit: report.commit,
      budget: used,
      visibility: opts.visibility,
      dropped: checked.dropped,
    }),
  );
  const reported = {
    ...summary,
    report: join(dir, "report.md"),
    findings: ranked.length,
    visibility: opts.visibility,
    security: ranked.filter(isSecurity).map((f) => f.n),
    verified: checked.ok,
    dropped: checked.dropped,
    budget,
  };
  return { status: "reported" as const, reported };
}
