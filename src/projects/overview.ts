// `factory projects` (#392): each registered project with its jobs from the factory home and its open GitHub items.
import { spawnSync } from "node:child_process";
import type { Project } from "./register.js";

export interface JobStatsLike {
  jobs: number;
  costUsd: number;
  last?: { issue: number; status: string; day: string };
}

export function projectRows(projects: Project[], jobStats: (p: Project) => JobStatsLike | undefined) {
  return projects.map((p) => {
    const gh = spawnSync("gh", ["api", `repos/${p.repo}/pulls?state=open&per_page=100`, "--jq", "length"], {
      encoding: "utf8",
      timeout: 20_000,
    });
    const issues = spawnSync("gh", ["api", `repos/${p.repo}`, "--jq", ".open_issues_count"], {
      encoding: "utf8",
      timeout: 20_000,
    });
    const pulls = gh.status === 0 ? Number(gh.stdout.trim()) : undefined;
    const openItems = issues.status === 0 ? Number(issues.stdout.trim()) : undefined;
    return {
      ...p,
      jobs: jobStats(p),
      github:
        pulls !== undefined && openItems !== undefined
          ? { openIssues: openItems - pulls, openPullRequests: pulls }
          : "unreachable",
    };
  });
}

/** The rows as text, two lines per project. */
export function overviewText(rows: ReturnType<typeof projectRows>): string[] {
  return rows.map((r) => {
    const jobs = r.jobs
      ? `${r.jobs.jobs} job(s), $${r.jobs.costUsd.toFixed(2)}` +
        (r.jobs.last ? `, last #${r.jobs.last.issue} ${r.jobs.last.status} on ${r.jobs.last.day}` : "")
      : "no factory home";
    const gh =
      typeof r.github === "string"
        ? "GitHub unreachable"
        : `${r.github.openIssues} open issue(s), ${r.github.openPullRequests} open PR(s)`;
    return `${r.name} (${r.repo}) · ${r.status}${r.milestone ? ` · ${r.milestone}` : ""}\n  ${jobs} · ${gh}`;
  });
}
