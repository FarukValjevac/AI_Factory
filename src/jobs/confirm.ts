// Fixes after a task's second review: the Lead's confirm-<task>.md instead of a third one (docs/job-gates.md).
// Everything this cannot read for certain counts against the confirmation: then the reviewer looks again.
import { cells } from "./depth.js";

/** The verdict and the reviewed commit of a review file (factory/templates/review.md). */
export function readReview(text: string): { approved: boolean; commit?: string } {
  const verdict = /^## Verdict\s+([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(text)?.[1]?.trim() ?? "";
  return {
    approved: /^\W*approved?\b(?!\s*\|)/i.test(verdict),
    commit: /\b(?:head|commit)\b[^\n0-9a-f]{0,6}`?([0-9a-f]{7,40})\b/i.exec(text)?.[1],
  };
}

interface Table {
  /** Column names in lower case. */
  header: string[];
  rows: string[][];
}

/** Every table that has all these columns. */
function findTables(text: string, columns: string[]): Table[] {
  return text
    .split(/\n(?!\s*\|)/)
    .map((b) => b.split("\n").filter((l) => l.trim().startsWith("|")))
    .map(([first, ...rest]) => ({
      header: cells(first ?? "").map((c) => c.toLowerCase()),
      rows: rest.filter((l) => !/^[\s|:-]+$/.test(l)).map(cells),
    }))
    .filter((t) => columns.every((c) => t.header.includes(c)));
}

/** The criteria the review calls not met; undefined when the section is missing or is more than a plain list. */
function unmetCriteria(review: string): string[] | undefined {
  const section = /^## Criteria not met[ \t]*$([\s\S]*?)(?=^#|$(?![\s\S]))/m.exec(review)?.[1];
  const lines = section?.split("\n").filter((l) => l.trim());
  // An indented line goes on with the item above it.
  if (!lines || lines.some((l, i) => !/^([-*+]|\d+\.)\s/.test(l) && !(i && /^\s/.test(l)) && !NONE.test(l)))
    return undefined;
  return lines.filter((l) => /^\S/.test(l) && !NONE.test(l));
}
const NONE = /^([-*+]\s+)?none\.?\s*$/i;

const plain = (cell: string) => cell.replace(/[`*]/g, "").trim();

/** Does the text name exactly this place, so that `a.ts:12` does not stand for `a.ts:1`? */
const names = (text: string, place: string) =>
  new RegExp(`(?<![\\w./-])${place.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\w|[.:/,-]\\w)`).test(text);

/** Does the text name every place of a finding's location, which can be a list: `a.ts:1`, `b.ts:7`? */
const namesAll = (text: string, location: string) => {
  const places = location.split(/[,;]/).map((p) => p.trim());
  // "a.ts:1, 7" or "a.ts:1, L7" counts only as a whole: a 7 on its own could stand for anything in the text.
  return names(text, location) || places.every((p) => /^\S*[./:]\S*$/.test(p) && names(text, p));
};

const roundOf = (review: string) => Number(/^\W*Round:\W*(\d+)/m.exec(review)?.[1] ?? 0);

/**
 * The review of the task's newest round. `files`: the job's review files by name; `tasks`: the plan's task numbers,
 * because a review-3.md in a job without a task 3 is a round of its own.
 * Undefined when the rounds do not say which one that is.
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
  const unclear = own.some((r) => !roundOf(r)) || (own[1] && roundOf(own[1]) === roundOf(own[0]!));
  return unclear ? undefined : own[0];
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
  const [findings] = findTables(review, ["severity", "location", "status"]);
  if (!findings || findTables(review, ["severity"]).length > 1)
    return again("the last review has no findings table, or more than one");
  const at = (row: string[], column: string) => plain(row[findings.header.indexOf(column)] ?? "");
  // The status is the last cell, also when a `|` in a finding added one.
  const open = findings.rows.filter((r) => !FIXED.test(plain(r.at(-1)!)));
  if (open.some((r) => !/^(major|minor)$/i.test(at(r, "severity"))))
    return again("the last review has an open blocker or an open finding of unknown severity");
  const majors = open.filter((r) => /^major$/i.test(at(r, "severity")));
  if (majors.some((r) => !/\w/.test(at(r, "location")))) return again("an open major names no location");
  const unmet = unmetCriteria(review);
  if (!unmet) return again("the last review does not list the criteria not met, or not as a plain list");
  if (!readReview(review).approved && !majors.length && !unmet.length)
    return again("the last review asks for changes but names no open major");

  const { commit } = readReview(confirmation);
  if (!commit || !isThisChange(commit))
    return ["the confirmation of the fixes does not name a commit with the change as it is now"];
  if (!/^\W*Design:\W*unchanged\W*$/im.test(confirmation))
    return ["the confirmation does not say `Design: unchanged`; a changed design needs another review"];
  const [fixes] = findTables(confirmation, ["finding", "fix", "test"]);
  if (!fixes?.rows.length) return ["the confirmation lists no fix"];
  const left = fixes.rows.map((r) => plain(r[fixes.header.indexOf("finding")] ?? ""));
  const out: string[] = [];
  // Every row stands for one finding or one criterion.
  for (const place of majors.map((r) => at(r, "location"))) {
    const i = left.findIndex((f) => !/^criterion\b/i.test(f) && namesAll(f, place));
    if (i < 0) out.push(`the confirmation has no row of its own for the open major at ${place}`);
    else left.splice(i, 1);
  }
  if (left.filter((f) => /^criterion\b/i.test(f)).length < unmet.length)
    out.push("the confirmation has no `Criterion …` row for every criterion the review calls not met");
  if (fixes.rows.some((r) => !/`[^`]*\w[^`]*`/.test(r.at(-1)!)))
    out.push("the confirmation names no test, in backticks, for one of the fixes");
  return out;
}
