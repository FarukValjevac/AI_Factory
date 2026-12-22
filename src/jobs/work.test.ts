import { expect, it } from "vitest";
import { type JobNotes, type OpenIssue, planWork } from "./work.js";

const issue = (number: number, more: Partial<OpenIssue> = {}): OpenIssue => ({
  number,
  title: `t${number}`,
  author_association: "OWNER",
  labels: [],
  ...more,
});
const pull = (number: number, headRefName: string, closes: number[] = []) => ({
  number,
  headRefName,
  isDraft: false,
  closingIssuesReferences: closes.map((n) => ({ number: n })),
});

it("goes on with begun work first, then starts the oldest, and leaves the rest alone", () => {
  const notes: Record<number, JobNotes> = {
    5: { files: ["spec.md", "plan.md"] },
    6: { files: ["plan.md"], waiting: "Which licence?\nmore" },
    3: { files: ["spec.md"] },
  };
  const work = planWork(
    [
      issue(9),
      issue(8),
      issue(7),
      issue(6),
      issue(5),
      issue(3),
      issue(2, { author_association: "NONE" }),
      issue(1, { labels: [{ name: "User Story" }], sub_issues_summary: { total: 4 } }),
      issue(10, { labels: [{ name: "User Story" }], sub_issues_summary: { total: 0 } }),
      issue(20, { pull_request: {} }),
    ],
    [pull(20, "8-fix"), pull(21, "other", [9]), pull(22, "77-x")],
    (n) => notes[n],
  );
  expect(work.map((w) => `${w.action} ${w.issue}`)).toEqual([
    "resume 5",
    "resume 8",
    "resume 9",
    "start 3",
    "start 7",
    "start 10",
    "wait 6",
    "skip 1",
    "skip 2",
  ]);
  expect(work.find((w) => w.issue === 9)?.pr).toBe(21);
  expect(work.find((w) => w.issue === 6)?.why).toBe("Which licence?");
});

it("takes only the issues asked for", () =>
  expect(planWork([issue(1), issue(2)], [], () => undefined, [2]).map((w) => w.issue)).toEqual([2]));
