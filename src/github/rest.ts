// GitHub over REST only: cloud sessions refuse the GraphQL interface that `gh pr` and `gh issue` use. The same calls
// work on a computer, so there is one way for both.
import type { PullRequest } from "../jobs/gate.js";
import type { OpenPull } from "../jobs/work.js";

/** The fields of a REST pull request that the factory reads. */
export interface RestPull {
  number: number;
  title: string;
  body: string | null;
  state: string;
  draft?: boolean;
  /** Only on a single pull request. */
  merged?: boolean;
  /** Null while GitHub works it out; only on a single pull request. */
  mergeable?: boolean | null;
  /** `blocked` by branch protection, `behind` its base, and others; only on a single pull request. */
  mergeable_state?: string;
  /** `repo` is null when the fork was deleted. */
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  base: { ref: string; repo: { full_name: string; default_branch: string } };
}

export interface RestCheckRun {
  id?: number;
  check_suite?: { id: number };
  name?: string;
  status: string;
  conclusion: string | null;
}

/** A run of a GitHub Actions workflow; each one has a check suite of its own. */
export interface RestWorkflowRun {
  check_suite_id: number;
  workflow_id: number;
  event: string;
  head_branch: string | null;
}

/**
 * Without the results a later run replaced: when a pull request event starts a workflow again on the same commit (an
 * edited text), GitHub lists the checks of both runs. Only a later result of the same check replaces one, never the
 * mere start of a run, and never a skipped check. In doubt both count.
 */
export function newestRuns(runs: RestCheckRun[], workflows: RestWorkflowRun[]): RestCheckRun[] {
  const bySuite = new Map(workflows.map((w) => [w.check_suite_id, w]));
  const workflow = (r: RestCheckRun) => {
    const w = r.check_suite && bySuite.get(r.check_suite.id);
    return w && /^pull_request/.test(w.event) ? `${w.workflow_id} ${w.event} ${w.head_branch}` : undefined;
  };
  return runs.filter((old) => {
    const key = workflow(old);
    if (key === undefined || old.id === undefined || !old.name) return true;
    const { id, name, check_suite } = old;
    return !runs.some(
      (r) =>
        r.name === name &&
        r.id !== undefined &&
        r.id > id &&
        r.check_suite?.id !== check_suite?.id &&
        r.conclusion !== "skipped" &&
        workflow(r) === key,
    );
  });
}

export interface RestStatus {
  context: string;
  state: string;
}

/** Issues of `repo` that a pull request's text closes: "Closes #12", "fixes owner/name#12" or the issue's URL. */
export function closingIssues(body: string | null, repo: string): number[] {
  // Comments (to the end when not closed) and code are no links.
  const text = (body ?? "").replace(/<!--[\s\S]*?(?:-->|$)|```[\s\S]*?(?:```|$)|`[^`\n]*`/g, " ");
  const refs = text.matchAll(
    /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|([\w.-]+\/[\w.-]+)?#)(\d+)\b/gi,
  );
  const own = [...refs].filter((m) => (m[1] ?? m[2] ?? repo).toLowerCase() === repo.toLowerCase());
  return [...new Set(own.map((m) => Number(m[3])))];
}

/** GitHub closes issues only from pull requests into the default branch. A link set in its sidebar is not in REST. */
export const toOpenPull = (p: RestPull, repo: string): OpenPull => ({
  number: p.number,
  headRefName: p.head.ref,
  isDraft: p.draft ?? false,
  closingIssuesReferences:
    p.base.ref === p.base.repo.default_branch
      ? closingIssues(p.body, repo).map((number) => ({ number }))
      : [],
});

/** A pull request with the results of its last commit, as the merge rules read it. */
export const toPullRequest = (p: RestPull, runs: RestCheckRun[], statuses: RestStatus[]): PullRequest => ({
  number: p.number,
  state: p.merged ? "MERGED" : p.state.toUpperCase(),
  isDraft: p.draft ?? false,
  mergeable: p.mergeable == null ? "UNKNOWN" : p.mergeable ? "MERGEABLE" : "CONFLICTING",
  headRefName: p.head.ref,
  headRefOid: p.head.sha,
  baseRefName: p.base.ref,
  isCrossRepository: p.head.repo?.full_name !== p.base.repo.full_name,
  statusCheckRollup: [
    ...runs.map((r) => ({
      name: r.name,
      status: r.status.toUpperCase(),
      conclusion: r.conclusion?.toUpperCase(),
    })),
    ...statuses.map((s) => ({ context: s.context, state: s.state.toUpperCase() })),
  ],
});

/**
 * What branch protection still holds against the merge. The REST merge does not stop for it when the token belongs to
 * an administrator, which `gh pr merge` did.
 */
export const protectionBlocker = (p: RestPull): string | undefined =>
  p.mergeable_state === "blocked"
    ? "branch protection blocks it: a required check or review is missing"
    : p.mergeable_state === "behind"
      ? "it is behind its base branch, which must be merged in first"
      : undefined;

/** Footers of the commits that tools or people read later: release notes, and authors other than Claude. */
export function keptFooters(messages: string[]): string {
  const kept = messages.flatMap((m) => {
    // A footer goes on over the next lines, up to an empty line or the next footer.
    const footers = m.split(/\n(?=\n|BREAKING CHANGE: |[\w-]+: )/).map((f) => f.trim());
    return footers.filter(
      (f) =>
        /^(BREAKING[ -]CHANGE|Release-As|Co-authored-by): /i.test(f) &&
        !/^Co-authored-by: .*@anthropic\.com>/i.test(f),
    );
  });
  return [...new Set(kept)].join("\n");
}

/**
 * Arguments of the squash merge. GitHub refuses when the head is no longer `sha`. In a cloud session, commits carry
 * trailers of the session, so `commits` (their messages) are reduced to the footers that count.
 */
export const mergeArgs = (repo: string, p: RestPull, commits?: string[]): string[] => [
  "-X",
  "PUT",
  `repos/${repo}/pulls/${p.number}/merge`,
  "-f",
  "merge_method=squash",
  "-f",
  `sha=${p.head.sha}`,
  ...(commits
    ? ["-f", `commit_title=${p.title} (#${p.number})`, "-f", `commit_message=${keptFooters(commits)}`]
    : []),
];
