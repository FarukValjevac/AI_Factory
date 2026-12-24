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
  /** `repo` is null when the fork was deleted. */
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  base: { ref: string; repo: { full_name: string } };
}

export interface RestCheckRun {
  name?: string;
  status: string;
  conclusion: string | null;
}

export interface RestStatus {
  context: string;
  state: string;
}

/** Issues of `repo` that a pull request's text closes: "Closes #12", "fixes owner/name#12" or the issue's URL. */
export function closingIssues(body: string | null, repo: string): number[] {
  const text = (body ?? "").replace(/<!--[\s\S]*?-->/g, "");
  const refs = text.matchAll(
    /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|([\w.-]+\/[\w.-]+)?#)(\d+)\b/gi,
  );
  const own = [...refs].filter((m) => (m[1] ?? m[2] ?? repo).toLowerCase() === repo.toLowerCase());
  return [...new Set(own.map((m) => Number(m[3])))];
}

export const toOpenPull = (p: RestPull, repo: string): OpenPull => ({
  number: p.number,
  headRefName: p.head.ref,
  isDraft: p.draft ?? false,
  closingIssuesReferences: closingIssues(p.body, repo).map((number) => ({ number })),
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
 * Arguments of the squash merge. GitHub refuses when the head is no longer `sha`. In a cloud session the commits are
 * written by Claude with its own trailers, so the message is the pull request's title alone.
 */
export const mergeArgs = (repo: string, p: RestPull, cloud: boolean): string[] => [
  "-X",
  "PUT",
  `repos/${repo}/pulls/${p.number}/merge`,
  "-f",
  "merge_method=squash",
  "-f",
  `sha=${p.head.sha}`,
  ...(cloud ? ["-f", `commit_title=${p.title} (#${p.number})`, "-f", "commit_message="] : []),
];
