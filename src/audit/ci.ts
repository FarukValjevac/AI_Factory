// A running CI is a requirement: the project's checks start by themselves on every pull request. A workflow file
// alone is not enough; one that only runs by hand or on a schedule lets untested code reach the default branch.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

/** CI of other providers: their triggers are set outside the file, so its presence counts. */
const OTHER_CI = [
  ".gitlab-ci.yml",
  ".circleci/config.yml",
  "azure-pipelines.yml",
  "Jenkinsfile",
  ".travis.yml",
];
const CHECKS = /test|check|lint|build|verify|\bci\b/i;

interface Workflow {
  on?: unknown;
  jobs?: Record<string, { uses?: string; steps?: { run?: string }[] } | null>;
}

/** Starts on pull requests, or on a push to any branch. */
function onPullRequests(on: unknown): boolean {
  if (typeof on === "string") return on === "pull_request" || on === "push";
  if (Array.isArray(on)) return on.some(onPullRequests);
  if (typeof on !== "object" || on === null) return false;
  if ("pull_request" in on) return true;
  const push = (on as { push?: object | null }).push;
  return push !== undefined && !(push && ("branches" in push || "tags" in push));
}

/** Runs the project's checks, unlike a workflow that only labels or looks at the title. */
function runsChecks(w: Workflow): boolean {
  return Object.values(w.jobs ?? {}).some(
    (j) => CHECKS.test(j?.uses ?? "") || j?.steps?.some((s) => CHECKS.test(s?.run ?? "")),
  );
}

export function ciOnPullRequests(dir: string): { ok: boolean; detail: string } {
  const other = OTHER_CI.filter((f) => existsSync(join(dir, f)));
  const folder = join(dir, ".github", "workflows");
  const files = existsSync(folder) ? readdirSync(folder).filter((f) => /\.ya?ml$/.test(f)) : [];
  const running = files.filter((f) => {
    try {
      const w = parse(readFileSync(join(folder, f), "utf8")) as Workflow | null;
      return w !== null && onPullRequests(w.on) && runsChecks(w);
    } catch {
      return false; // GitHub does not run a file it cannot read either
    }
  });
  const found = [...running.map((f) => `.github/workflows/${f}`), ...other];
  if (found.length) return { ok: true, detail: found.join(", ") };
  return {
    ok: false,
    detail: files.length
      ? `no workflow runs the project's checks on pull requests (found: ${files.join(", ")})`
      : "no CI configuration",
  };
}

/** For the Lead, when a job starts in a project without running CI; undefined when CI runs. */
export function ciRule(dir: string): string | undefined {
  const ci = ciOnPullRequests(dir);
  if (ci.ok) return undefined;
  return (
    `Running CI is a requirement and missing here: ${ci.detail}. Make it the first task, before the request: the ` +
    "project's own checks run on every pull request and on pushes to the default branch. When a comment or an owner's " +
    "answer says it is off on purpose, or it would cost money, ask the owner first. Local checks do not replace it: " +
    "nothing counts as done or gets merged before a green CI run."
  );
}
