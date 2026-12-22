// `/factory:run` works through the project's open issues. The order and what may start is decided here, from GitHub and
// the job folders, so a new session goes on where a dead one stopped; nothing about it is kept in the project.
import { trustedAuthor } from "./job.js";

export interface OpenIssue {
  number: number;
  title: string;
  author_association?: string;
  labels: { name: string }[];
  sub_issues_summary?: { total: number };
  /** Set by GitHub on pull requests, which its issue list contains too. */
  pull_request?: unknown;
}

export interface OpenPull {
  number: number;
  headRefName: string;
  isDraft: boolean;
  closingIssuesReferences: { number: number }[];
}

/** What the home's jobs/<issue>/ folder holds. */
export interface JobNotes {
  files: string[];
  /** Content of waiting.md: the question the owner has not answered yet. */
  waiting?: string;
}

export type WorkAction = "resume" | "start" | "wait" | "skip";

export interface WorkItem {
  issue: number;
  title: string;
  action: WorkAction;
  why: string;
  pr?: number;
}

const ORDER: WorkAction[] = ["resume", "start", "wait", "skip"];

/** Every open issue with what to do about it: begun work first, then the oldest. */
export function planWork(
  issues: OpenIssue[],
  pulls: OpenPull[],
  notes: (issue: number) => JobNotes | undefined,
  only: number[] = [],
): WorkItem[] {
  return issues
    .filter((i) => !i.pull_request && (!only.length || only.includes(i.number)))
    .map((i): WorkItem => {
      const pull = pulls.find(
        (p) =>
          p.closingIssuesReferences.some((c) => c.number === i.number) ||
          p.headRefName.startsWith(`${i.number}-`),
      );
      const n = notes(i.number);
      const item = (action: WorkAction, why: string): WorkItem => ({
        issue: i.number,
        title: i.title,
        action,
        why,
        ...(pull ? { pr: pull.number } : {}),
      });
      // The issue's text becomes instructions: from strangers it does not.
      if (!trustedAuthor(i.author_association)) return item("skip", "opened by someone outside the project");
      const story = i.labels.some((l) => /^user story$/i.test(l.name));
      if (story && i.sub_issues_summary?.total) return item("skip", "a story: its sub-issues are the work");
      if (n?.waiting !== undefined)
        return item("wait", n.waiting.trim().split("\n")[0] || "the owner's answer");
      if (pull) return item("resume", `pull request #${pull.number} is open`);
      if (n?.files.includes("plan.md")) return item("resume", "planned, no pull request yet");
      return item("start", story ? "a story without sub-issues: plan them first" : "new");
    })
    .sort((a, b) => ORDER.indexOf(a.action) - ORDER.indexOf(b.action) || a.issue - b.issue);
}
