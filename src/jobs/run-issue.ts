// The real-world side of `factory run-issue` (#392): the job's dependencies on claude, gh, git, docker and Telegram,
// and the final acceptance with its merge decision. The CLI parses the arguments and runs the checks before a job.
import { closeSync, existsSync, openSync, readFileSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { Telegram } from "../telegram/client.js";
import { closesIssue, type JobDeps, type JobResult } from "./job.js";
import { askOwner, notifyOwner } from "../decisions/ask.js";
import { logDecision } from "../decisions/log.js";
import { classify, loadHomePolicy } from "../decisions/policy.js";
import { closeQuestion, openQuestion } from "../watchdog/watchdog.js";
import { criteriaOutcome, parseCriteria, readCriteriaReport } from "./criteria.js";
import { evidenceLines, finalAcceptance, mergeCard } from "../acceptance/final.js";
import { loadAcceptance } from "../acceptance/acceptance.js";
import { loadActivation, type Activation } from "../config/activation.js";
import { askHost, shortenReport } from "./digest.js";
import { parseComposeLs } from "./hygiene.js";
import { hostModel, RUNTIMES } from "../runtimes/index.js";
import { limitsReached, parseUsage } from "../usage/plan.js";
import { home as homePaths } from "../projects/home.js";

export interface RunIssueContext {
  root: string;
  home: string;
  /** The project's GitHub repository (owner/name), for links in cards. */
  repo: string | undefined;
  /** `gh api` in the checkout. */
  gh: (...args: string[]) => string;
  tg: Telegram | undefined;
  /** Telegram messages still being sent: the CLI waits for them before it exits. */
  pending: Promise<unknown>[];
}

export function systemJobDeps(ctx: RunIssueContext): JobDeps {
  const { root, home, gh, tg, pending } = ctx;
  return {
    claude: (a, env, logFile, bin = "claude") => {
      // stdout goes straight into the attempt log, so the watchdog sees the job's progress while it runs.
      const fd = openSync(logFile, "w");
      try {
        spawnSync(bin, a, {
          cwd: root,
          env: { ...process.env, ...env },
          stdio: ["ignore", fd, "inherit"],
        });
      } finally {
        closeSync(fd);
      }
      return readFileSync(logFile, "utf8");
    },
    findPullRequest: (issue) => {
      // Read-only: the job's final pull request, open or merged into the default branch (task pull requests
      // into the job's own branch do not count).
      const base = (JSON.parse(gh("repos/{owner}/{repo}")) as { default_branch: string }).default_branch;
      const pulls = JSON.parse(
        gh(`repos/{owner}/{repo}/pulls?state=all&base=${encodeURIComponent(base)}&per_page=100`),
      ) as { html_url: string; body: string | null; state: string; merged_at: string | null }[];
      return pulls.find((p) => (p.state === "open" || p.merged_at) && closesIssue(p.body, issue))?.html_url;
    },
    updateIssue: (issue, body, comment) => {
      gh(`repos/{owner}/{repo}/issues/${issue}`, "-X", "PATCH", "-f", `body=${body}`);
      if (comment) gh(`repos/{owner}/{repo}/issues/${issue}/comments`, "-f", `body=${comment}`);
    },
    notify: (event, text) => {
      console.error(text);
      if (tg && classify(loadHomePolicy(home), event).class !== "never")
        pending.push(
          // The end-of-job report is shortened by the project's agent; anything else goes as it is.
          (event === "run_finished" || event === "budget_warning"
            ? shortenReport(text, askHost(loadActivation(home, "activation.yml").orchestrator.name))
            : Promise.resolve(text)
          ).then((t) => notifyOwner(tg, event, t, ctx.repo)),
        );
    },
    now: () => new Date(),
    planLimits: (max) => {
      const { orchestrator, levels } = loadActivation(home, "activation.yml");
      const text = RUNTIMES[orchestrator.name].planUsage?.();
      if (!text) return [];
      const models = Object.values(levels).map((l) => hostModel(orchestrator.name, l.model));
      return limitsReached(parseUsage(text), max, models);
    },
    // Compose projects of job helpers in worktrees (lesson 45); docker absent or unreadable: no cleanup.
    docker: {
      list: () => {
        const r = spawnSync("docker", ["compose", "ls", "-a", "--format", "json"], {
          encoding: "utf8",
          timeout: 30_000,
        });
        return r.status === 0 ? parseComposeLs(r.stdout) : undefined;
      },
      down: (name) => {
        spawnSync("docker", ["compose", "-p", name, "down", "-v"], { stdio: "ignore", timeout: 180_000 });
      },
    },
    realRoot: realpathSync(root),
    // The main checkout's state after the run (lesson 46): read-only.
    checkout: () => {
      const git = (...a: string[]) => {
        const r = spawnSync("git", a, { cwd: root, encoding: "utf8" });
        if (r.status !== 0) throw new Error(r.stderr.trim());
        return r.stdout;
      };
      const head = spawnSync("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], {
        cwd: root,
        encoding: "utf8",
      });
      const defaultBranch =
        head.status === 0
          ? head.stdout.trim().replace(/^origin\//, "")
          : (JSON.parse(gh("repos/{owner}/{repo}")) as { default_branch: string }).default_branch;
      return {
        branch: git("rev-parse", "--abbrev-ref", "HEAD").trim(),
        defaultBranch,
        porcelain: git("status", "--porcelain"),
      };
    },
  };
}

export interface Acceptance {
  passed: boolean;
  merged: boolean;
  evidence: string[];
  decision?: string;
}

/** Final acceptance (#254): checks the job's pull request on a fresh copy and gets the merge decided. */
export async function acceptJob(
  ctx: RunIssueContext & { holdout: string; activation: Activation },
  issue: { number: number; title: string; body: string | null },
  result: JobResult,
  prNumber: number,
): Promise<Acceptance> {
  const { root, home, gh, tg, pending, activation } = ctx;
  const n = issue.number;
  const raw = issue;
  let acceptance: Acceptance;
  try {
    const git = (...a: string[]) => {
      const r = spawnSync("git", a, { cwd: root, encoding: "utf8" });
      if (r.status !== 0) throw new Error(`git ${a[0]} failed: ${r.stderr.trim()}`);
      return r.stdout.trim();
    };
    const defaultBranch = (JSON.parse(gh("repos/{owner}/{repo}")) as { default_branch: string })
      .default_branch;
    git("fetch", "-q", "origin", defaultBranch);
    git("fetch", "-q", "origin", `pull/${prNumber}/head`);
    const sha = git("rev-parse", "FETCH_HEAD");
    const body = raw.body ?? "";
    const crit = criteriaOutcome(body, readCriteriaReport(join(homePaths.jobs(home), String(n))));
    const boxes = parseCriteria(body);
    const holdout = ctx.holdout;
    const report = finalAcceptance({
      root,
      sha,
      base: `origin/${defaultBranch}`,
      link: activation.jobs.final_link,
      check: activation.jobs.final_check,
      checkTimeoutSeconds: activation.jobs.final_check_timeout_seconds,
      holdout: existsSync(join(holdout, "scenarios.yml"))
        ? { dir: holdout, cfg: loadAcceptance(holdout) }
        : undefined,
      criteria: { ...crit, total: boxes.length, alreadyTicked: boxes.filter((b) => b.checked).length },
      evidenceDir: join(homePaths.runs(home), `${n}-acceptance-${Date.now()}`),
      criteriaFile: join(homePaths.jobs(home), String(n), "criteria.json"),
    });
    const evidence = evidenceLines(report);
    const merge = () =>
      spawnSync("gh", ["pr", "merge", String(prNumber), "--squash", "--delete-branch"], {
        cwd: root,
        encoding: "utf8",
      }).status === 0;
    const policy = classify(loadHomePolicy(home), "merge_to_main");
    acceptance = {
      passed: report.passed,
      merged: false,
      evidence: [...evidence, `Evidence: ${report.evidence}`],
    };
    if (policy.class === "ask") {
      if (tg) {
        const card = mergeCard(
          { number: n, title: raw.title },
          { number: prNumber, url: result.pullRequest as string },
          report,
          result.costUsd,
        );
        // While the card waits, the watchdog knows the run waits for the owner, not that it is stuck.
        const question = openQuestion(home, card.title, new Date());
        let answer;
        try {
          answer = await askOwner(tg, card, {
            timeoutMinutes: policy.timeoutMinutes,
            repo: ctx.repo,
          });
        } finally {
          closeQuestion(question);
        }
        logDecision(home, card, answer, "telegram");
        acceptance.decision = answer.status === "answered" ? answer.option : answer.status;
        if (answer.status === "answered" && answer.index === 0) acceptance.merged = merge();
      } else {
        acceptance.decision = "no_telegram";
      }
    } else if (report.passed) {
      // The owner's policy leaves merging to the factory: only a fully passed acceptance merges.
      acceptance.merged = merge();
      if (tg)
        pending.push(
          notifyOwner(
            tg,
            "run_finished",
            `#${n} accepted and merged (#${prNumber}).\n${evidence.join("\n")}`,
            ctx.repo,
          ),
        );
    } else if (tg) {
      pending.push(
        notifyOwner(
          tg,
          "job_stopped",
          `#${n}: not merged, acceptance failed (#${prNumber}).\n${evidence.join("\n")}`,
          ctx.repo,
        ),
      );
    }
  } catch (e) {
    acceptance = {
      passed: false,
      merged: false,
      evidence: [`Acceptance could not run: ${(e as Error).message}`],
    };
    if (tg) pending.push(notifyOwner(tg, "job_stopped", `#${n}: ${acceptance.evidence[0]}`, ctx.repo));
  }
  return acceptance;
}
