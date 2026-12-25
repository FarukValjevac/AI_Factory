// Fixes after a task's second review: the Lead's confirm-<task>.md instead of a third one (docs/job-gates.md).
// Everything this cannot read for certain counts against the confirmation: then the reviewer looks again.
import { cells } from "./depth.js";
import { readReview } from "./gate.js";

interface Table {
  /** Column names in lower case. */
  header: string[];
  rows: string[][];
}

/** The first table that has all these columns. */
function findTable(text: string, columns: string[]): Table | undefined {
  const blocks = text.split(/\n(?!\s*\|)/).map((b) => b.split("\n").filter((l) => l.trim().startsWith("|")));
  for (const [first, ...rest] of blocks) {
    const header = cells(first ?? "").map((c) => c.toLowerCase());
    if (columns.every((c) => header.includes(c)))
      return { header, rows: rest.filter((l) => !/^[\s|:-]+$/.test(l)).map(cells) };
  }
  return undefined;
}

const plain = (cell: string) => cell.replace(/[`*]/g, "").trim();

const roundOf = (review: string) => Number(/^\W*Round:\W*(\d+)/m.exec(review)?.[1] ?? 0);

/**
 * The review of the task's newest round. `files`: the job's review files by name; `tasks`: the plan's task numbers,
 * because a review-3.md in a job without a task 3 is a round of its own.
 */
export function newestReview(
  files: Record<string, string>,
  task: string,
  tasks: string[],
): string | undefined {
  const own = Object.entries(files)
    .filter(([name]) => {
      const of = /^review-?(\w*)/.exec(name)?.[1] ?? "";
      return of === task || !tasks.includes(of);
    })
    .map(([, text]) => text)
    .sort((a, b) => roundOf(b) - roundOf(a));
  return own[1] !== undefined && roundOf(own[1]) === roundOf(own[0]!) ? undefined : own[0];
}

// "fixed in part" or "fixed, except …" is still open.
const FIXED = /^fixed( \(?((in )?(round \d+|[0-9a-f]{7,40}))\)?)?\.?$/i;

/** What speaks against taking the confirmation in place of a third review; empty means it counts. */
export function confirmationGaps(
  review: string | undefined,
  confirmation: string,
  isThisChange: (commit: string) => boolean,
): string[] {
  const again = (why: string) => [`${why}: it needs another review`];
  if (!review || roundOf(review) < 2)
    return ["fixes are confirmed without a review only after the task's second round"];
  const findings = findTable(review, ["severity", "location", "status"]);
  if (!findings) return again("the last review has no findings table");
  const at = (row: string[], column: string) => plain(row[findings.header.indexOf(column)] ?? "");
  // The status is the last cell, also when a `|` in a finding added one.
  const open = findings.rows.filter((r) => !FIXED.test(plain(r.at(-1)!)));
  if (open.some((r) => !/^(major|minor)$/i.test(at(r, "severity"))))
    return again("the last review has an open blocker or an open finding of unknown severity");
  const majors = open.filter((r) => /^major$/i.test(at(r, "severity")));
  if (majors.some((r) => !/\w/.test(at(r, "location")))) return again("an open major names no location");
  const unmet = (/^## Criteria not met\s*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(review)?.[1] ?? "")
    .split("\n")
    .filter((l) => /^\s*([-*]|\d+\.)\s/.test(l) && !/^\W*none\b/i.test(l));
  if (!readReview(review).approved && !majors.length && !unmet.length)
    return again("the last review asks for changes but names no open major");

  const { commit } = readReview(confirmation);
  if (!commit || !isThisChange(commit))
    return ["the confirmation of the fixes does not name a commit with the change as it is now"];
  if (!/^\W*Design:\W*unchanged\W*$/im.test(confirmation))
    return ["the confirmation does not say `Design: unchanged`; a changed design needs another review"];
  const fixes = findTable(confirmation, ["finding", "fix", "test"]);
  if (!fixes?.rows.length) return ["the confirmation lists no fix"];
  const finding = fixes.rows.map((r) => plain(r[fixes.header.indexOf("finding")] ?? ""));
  const out = majors
    .map((r) => at(r, "location"))
    .filter((place) => !finding.some((f) => f.includes(place)))
    .map((place) => `the confirmation has no row for the open major at ${place}`);
  if (finding.filter((f) => /^criterion\b/i.test(f)).length < unmet.length)
    out.push("the confirmation has no `Criterion …` row for every criterion the review calls not met");
  if (fixes.rows.some((r) => !/`[^`]*\w[^`]*`/.test(r.at(-1)!)))
    out.push("the confirmation names no test, in backticks, for one of the fixes");
  return out;
}
