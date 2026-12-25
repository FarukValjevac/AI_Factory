// The two script steps of a job (docs/job-gates.md). `factory gate` runs the project's fast checks on a task's
// committed work before any reviewer starts, so no review is spent on red work and nobody repeats the checks.
// `factory merge` merges a pull request only when nothing is missing: green CI, a review of exactly this change, and
// the owner's yes where decisions.yml asks for it. Scripts decide these; the Lead cannot talk its way past them.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { join } from "node:path";
import type { DecisionClass } from "../decisions/policy.js";
import type { Depth } from "./depth.js";
import { guarded } from "./guarded.js";

export interface GateCheck {
  name: string;
  ok: boolean;
  ms: number;
  /** Failed beside the others and passed alone: a slow machine or a flaky test. */
  secondRun?: boolean;
  /** The end of the output, for a failed check. */
  log?: string;
}

export interface GateReport {
  task: string;
  commit: string;
  pass: boolean;
  checks: GateCheck[];
  /** Changed files that decide what the checks can catch; the reviewer looks at these first. */
  watch: string[];
}

/** The project's fast checks: its lint, typecheck and test scripts, else the home's final_check. No builds: CI runs them. */
export function gateCommands(dir: string, finalCheck?: string): string[] {
  const file = join(dir, "package.json");
  const scripts = existsSync(file)
    ? ((JSON.parse(readFileSync(file, "utf8")) as { scripts?: Record<string, string> }).scripts ?? {})
    : {};
  const found = ["format:check", "lint", "typecheck", "test"].filter((s) => scripts[s]);
  if (found.length) return found.map((s) => `npm run -s ${s}`);
  return finalCheck ? [finalCheck] : [];
}

const CHECK_FILES =
  /(^|\/)(package\.json|tsconfig[^/]*\.json|\.?eslint[^/]*|(vitest|jest|playwright)\.config\.[^/]+)$|^\.github\/workflows\//;
const TEST_FILES = /(^|\/)(tests?|__tests__|e2e)\/|\.(test|spec)\.[^/]+$/;

/** From `git diff --name-status`: changed check settings, and tests that were changed or removed (new ones are fine). */
export function watchFiles(nameStatus: string): string[] {
  return nameStatus
    .split("\n")
    .map((l) => l.split("\t"))
    .filter(([s, f]) => s && f && (CHECK_FILES.test(f) || (!s.startsWith("A") && TEST_FILES.test(f))))
    .map(([s, f]) => `${f}${s!.startsWith("D") ? " (deleted)" : ""}`);
}

/** Runs one command in `dir`; the gate starts them together, they do not depend on each other. */
export function runCheck(name: string, dir: string, timeoutMs = 600_000): Promise<GateCheck> {
  return new Promise((done) => {
    const start = Date.now();
    let text = "";
    const p = spawn(...guarded("sh", ["-c", name]), {
      cwd: dir,
      timeout: timeoutMs,
      env: { ...process.env, CI: "1" },
    });
    const add = (b: Buffer) => (text = (text + b.toString()).slice(-4000));
    p.stdout.on("data", add);
    p.stderr.on("data", add);
    p.on("close", (code) =>
      done({ name, ok: code === 0, ms: Date.now() - start, ...(code === 0 ? {} : { log: text.trim() }) }),
    );
  });
}

/** More work waiting than the machine has cores: other jobs run here too. */
const isBusy = () => loadavg()[0]! > cpus().length;

/** All checks side by side, or in turn on a busy machine; one that fails runs once more alone, since a busy machine makes tests time out. */
export async function runChecks(commands: string[], dir: string, busy = isBusy()): Promise<GateCheck[]> {
  const checks: GateCheck[] = [];
  if (busy) for (const c of commands) checks.push(await runCheck(c, dir));
  else checks.push(...(await Promise.all(commands.map((c) => runCheck(c, dir)))));
  for (const [i, c] of checks.entries()) {
    if (c.ok) continue;
    const again = await runCheck(c.name, dir);
    checks[i] = { ...again, ms: c.ms + again.ms, ...(again.ok ? { secondRun: true } : {}) };
  }
  return checks;
}

export function renderGate(r: GateReport): string {
  return [
    `# Checks: task ${r.task}`,
    "",
    `Result: ${r.pass ? "PASS" : "FAIL"} at commit \`${r.commit}\``,
    "",
    ...r.checks.map(
      (c) =>
        `- ${c.ok ? "ok" : "FAILED"} \`${c.name}\` (${Math.round(c.ms / 1000)} s)${c.secondRun ? ", only on a second run, alone: a flaky or slow test" : ""}`,
    ),
    "",
    ...(r.watch.length
      ? ["Look at these first, they decide what the checks can catch:", ...r.watch.map((f) => `- ${f}`), ""]
      : []),
    ...(r.pass
      ? ["Reviewer: these ran on this commit. Do not run them again; run only what looks doubtful."]
      : r.checks.flatMap((c) => (c.log ? [`## ${c.name}`, "", "```", c.log, "```", ""] : []))),
    "",
  ].join("\n");
}

export interface PullRequest {
  number: number;
  state: string;
  isDraft: boolean;
  mergeable: string;
  headRefName: string;
  headRefOid: string;
  baseRefName: string;
  isCrossRepository: boolean;
  statusCheckRollup: {
    name?: string;
    context?: string;
    status?: string;
    conclusion?: string;
    state?: string;
  }[];
}

/** What GitHub's checks say: every one finished and none failed; `none` when there are no checks at all. */
export function ciState(pr: Pick<PullRequest, "statusCheckRollup">): "green" | "pending" | "red" | "none" {
  // A check run has status and conclusion, a commit status only state.
  const results = pr.statusCheckRollup.map((c) =>
    c.state ? c.state : c.status === "COMPLETED" ? (c.conclusion ?? "") : "PENDING",
  );
  if (!results.length) return "none";
  if (results.some((r) => !["SUCCESS", "NEUTRAL", "SKIPPED", "PENDING", "EXPECTED"].includes(r)))
    return "red";
  if (results.some((r) => r === "PENDING" || r === "EXPECTED")) return "pending";
  return results.includes("SUCCESS") ? "green" : "none";
}

/** The verdict and the reviewed commit of a review file (factory/templates/review.md). */
export function readReview(text: string): { approved: boolean; commit?: string } {
  const verdict = /^## Verdict\s+([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(text)?.[1]?.trim() ?? "";
  return {
    approved: /^\W*approved?\b(?!\s*\|)/i.test(verdict),
    commit: /\b(?:head|commit)\b[^\n0-9a-f]{0,6}`?([0-9a-f]{7,40})\b/i.exec(text)?.[1],
  };
}

/** The cells of every table row, without the line under the header. */
const tableRows = (text: string) =>
  text
    .split("\n")
    .filter((l) => /^\s*\|/.test(l) && !/^[\s|:-]+$/.test(l))
    .map((l) =>
      l
        .trim()
        .replace(/^\||\|$/g, "")
        .split(/(?<!\\)\|/)
        .map((c) => c.trim()),
    );

/**
 * What speaks against taking the Lead's confirm-<task>.md in place of a third review; empty means it counts.
 * `review`: the task's review file, which the second round updated.
 */
export function confirmationGaps(
  review: string | undefined,
  confirmation: string,
  isThisChange: (commit: string) => boolean,
): string[] {
  if (!(Number(/^\W*Round:\W*(\d+)/m.exec(review ?? "")?.[1]) >= 2))
    return ["fixes are confirmed without a review only after the second round"];
  // In any cell: a reviewer who numbers the findings puts the severity in the second column.
  const open = (severity: string) =>
    tableRows(review!).filter(
      (r) =>
        r.some((c) => new RegExp(`^\\W*${severity}s?\\b(?! */)`, "i").test(c)) &&
        !/^\W*fixed\b/i.test(r.at(-1)!),
    ).length;
  if (open("blocker")) return ["a blocker was open after the last review: it needs another review"];
  if (!readReview(review!).approved && !open("major"))
    return ["the last review asks for changes but its table shows no open major: it needs another review"];
  const { commit } = readReview(confirmation);
  if (!commit || !isThisChange(commit))
    return ["the confirmation of the fixes does not name a commit with the change as it is now"];
  const rows = tableRows(confirmation).filter((r) => !/^\W*finding\b/i.test(r[0]!));
  if (!rows.length || rows.length < open("major"))
    return ["the confirmation does not list a fix for every open major finding"];
  return rows.some((r) => r.length < 3 || !/\w/.test(r.at(-1)!) || /^\W*(none|no|n\/a)\W*$/i.test(r.at(-1)!))
    ? ["the confirmation names no test for one of the fixes"]
    : [];
}

/** Did the owner choose to merge this pull request, in the home's decision log? */
export function ownerApprovedMerge(logDir: string, pr: number): boolean {
  if (!existsSync(logDir)) return false;
  return readdirSync(logDir)
    .filter((f) => f.endsWith(".md"))
    .some((f) => {
      const t = readFileSync(join(logDir, f), "utf8");
      const outcome = /^- Outcome: Chose \*\*[A-Z]\)\s*(.+?)\*\*/m.exec(t)?.[1] ?? "";
      return (
        /^- Event: `merge/m.test(t) &&
        /^- Decided by: owner/m.test(t) &&
        new RegExp(`(#|/pull/)${pr}\\b`).test(t) &&
        /^(yes|merge|approve)\b/i.test(outcome)
      );
    });
}

export interface MergeFacts {
  pr: PullRequest;
  defaultBranch: string;
  /** Undefined without a job: then there is no plan to read a depth from. */
  depth?: Depth;
  /** Every review file of the job. */
  reviews: string[];
  /** The task's own review file and the Lead's confirm-<task>.md, for fixes after the second review. */
  taskReview?: string;
  confirmation?: string;
  /** Is the change the reviewer saw the change this pull request makes now? */
  reviewedNow: (commit: string) => boolean;
  /** The task's gate result; it counts only for task branches, where CI may not run. */
  gate?: GateReport;
  policy: DecisionClass;
  ownerApproved: boolean;
  headless: boolean;
}

/** Everything that speaks against merging; empty means merge. */
export function mergeBlockers(f: MergeFacts): string[] {
  const { pr } = f;
  const out: string[] = [];
  const intoDefault = pr.baseRefName === f.defaultBranch;
  if (pr.state !== "OPEN") return [`the pull request is ${pr.state.toLowerCase()}`];
  if (pr.isDraft) out.push("the pull request is a draft");
  if (pr.mergeable !== "MERGEABLE")
    out.push(
      pr.mergeable === "CONFLICTING" ? "it conflicts with its base" : "GitHub is still working out conflicts",
    );
  const ci = ciState(pr);
  const gated = f.gate?.pass === true && f.gate.commit === pr.headRefOid;
  if (ci === "red") out.push("CI is red");
  else if (ci === "pending") out.push("CI is still running");
  else if (ci === "none" && (intoDefault || !gated)) out.push("no CI check ran on it");
  if (f.depth !== "light") {
    // Later rounds are separate files, so the commit a review names decides which of them count.
    const now = f.reviews.map(readReview).filter((r) => r.commit && f.reviewedNow(r.commit));
    if (!f.reviews.length) out.push("there is no review");
    else if (!now.length && f.confirmation !== undefined)
      out.push(...confirmationGaps(f.taskReview, f.confirmation, f.reviewedNow));
    else if (!now.length) out.push("no review names a commit with the change as it is now");
    else if (!now.every((r) => r.approved)) out.push("the review does not approve it");
  }
  if (intoDefault && f.headless) out.push("a headless job never merges into the default branch");
  else if (intoDefault && f.policy === "ask" && !f.ownerApproved)
    out.push("decisions.yml asks the owner first, and the decision log holds no yes for it");
  return out;
}
