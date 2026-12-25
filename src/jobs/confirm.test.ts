import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { confirmationGaps, newestReview, readReview } from "./confirm.js";

it("reads the verdict and commit as reviewers write them", () => {
  const t =
    "Diff: `git diff origin/main...origin/97-x` (head `279ab4e5`)\n\n## Verdict\n\n**approve**\n\nFine.\n";
  expect(readReview(t)).toEqual({ approved: true, commit: "279ab4e5" });
  expect(readReview("## Verdict\n\nnot approved\n").approved).toBe(false);
});

const row = (severity: string, status: string, place = "a.ts:1") =>
  `| ${severity} | skill | \`${place}\` | a \\| b | x | ${status} |\n`;
const HEAD =
  "| Severity | Category | Location | Finding | Suggested fix | Status |\n| --- | --- | --- | --- | --- | --- |\n";
const review = (
  rows: string,
  { round = 2, verdict = "changes-requested", unmet = "- None", head = HEAD } = {},
) =>
  `# Review: task 1\n\nRound: ${round} · Commit: \`bbbbbbbb\`\n\n## Verdict\n\n${verdict}\n\n## Findings\n\n${head}${rows}\n## Criteria not met\n\n${unmet}\n`;
const fix = (finding = "`a.ts:1`", test = "`a.test.ts: keeps b`") => `| ${finding} | done | ${test} |\n`;
const confirm = (...rows: string[]) =>
  `Commit: \`aaaaaaaa\`\nDesign: unchanged\n\n| Finding | Fix | Test |\n| --- | --- | --- |\n${rows.join("")}`;
const gaps = (r: string | undefined, c: string) => confirmationGaps(r, c, (sha) => sha.startsWith("a"));

const major = review(row("major", "open"));

describe("confirmationGaps", () => {
  it("takes a fix with its test for every open major", () => {
    expect(gaps(major, confirm(fix()))).toEqual([]);
    expect(
      gaps(
        review(row("blocker", "fixed") + row("**blocker**", "fixed (round 2)") + row("Major", "open")),
        confirm(fix("major at `a.ts:1`: x")),
      ),
    ).toEqual([]);
  });

  it("takes fixes of minors after an approval", () => {
    expect(gaps(review(row("minor", "open"), { verdict: "approve" }), confirm(fix("`b.ts`")))).toEqual([]);
  });

  it("takes a criterion that is met now", () => {
    const unmet = review(row("major", "open"), { unmet: "- Criterion 2: no test" });
    expect(gaps(unmet, confirm(fix(), fix("Criterion 2")))).toEqual([]);
    expect(gaps(unmet, confirm(fix()))).toEqual([expect.stringMatching(/Criterion/)]);
  });

  it("wants a row of its own for each major at one place", () => {
    const both = review(row("major", "open") + row("major", "open"));
    expect(gaps(both, confirm(fix()))).toEqual([expect.stringMatching(/no row of its own/)]);
    expect(gaps(both, confirm(fix(), fix()))).toEqual([]);
  });

  it.each(["+ Criterion 2: no test", "- None, apart from criterion 2", "- Criterion 2\n  goes on here"])(
    "sees the criterion not met in %j",
    (unmet) => {
      const last = review(row("major", "open"), { unmet });
      expect(gaps(last, confirm(fix()))).toEqual([expect.stringMatching(/Criterion/)]);
      expect(gaps(last, confirm(fix(), fix("Criterion 2")))).toEqual([]);
    },
  );

  it.each(["", "None.", "- None"])("reads %j as nothing unmet", (unmet) => {
    expect(gaps(review(row("major", "open"), { unmet }), confirm(fix()))).toEqual([]);
  });

  it("wants every place of a finding that names several", () => {
    const several = review(row("major", "open", "a.ts:1`, `b.ts:7"));
    expect(gaps(several, confirm(fix("`a.ts:1`, `b.ts:7`")))).toEqual([]);
    expect(gaps(several, confirm(fix("`b.ts:7` and `a.ts:1`")))).toEqual([]);
    expect(gaps(several, confirm(fix("`a.ts:1`")))).toEqual([expect.stringMatching(/a\.ts:1, b\.ts:7/)]);
    expect(gaps(several, confirm(fix("`a.ts:1`, `b.ts:7-9`")))).toEqual([expect.stringMatching(/no row/)]);
  });

  it.each([
    ["a.ts:1, 7", "`a.ts:1` with 7 tests"],
    ["a.ts:1, L7", "`a.ts:1`; `b.ts` L7"],
    ["a.ts:1; tests", "`a.ts:1` fixed, tests added"],
    ["a.ts:1, 7, b.ts:3", "`a.ts:1`, `b.ts:3`"],
    ["a,b.ts:1", "`b.ts:1`"],
  ])("takes the location %j only as a whole", (location, other) => {
    const last = review(row("major", "open", location));
    expect(gaps(last, confirm(fix(location)))).toEqual([]);
    expect(gaps(last, confirm(fix(other)))).toEqual([expect.stringMatching(/no row/)]);
  });

  const numbered = "| # | Severity | Location | Status |\n| --- | --- | --- | --- |\n";
  it.each<[string, string, RegExp]>([
    ["the first round", review(row("major", "open"), { round: 1 }), /second round/],
    ["an open blocker", review(row("blocker", "open") + row("major", "open")), /blocker/],
    ["a blocker fixed in part", review(row("blocker", "fixed in part, still open for POST")), /blocker/],
    [
      "a blocker fixed with an exception",
      review(row("blocker", "fixed, except nested calls: see 7")),
      /blocker/,
    ],
    ["a security blocker", review(row("security blocker", "open") + row("major", "open")), /blocker/],
    ["an unknown severity", review(row("critical", "open") + row("major", "open")), /unknown severity/],
    [
      "a blocker in a numbered table",
      review("| 1 | blocker | `a.ts:1` | open |\n", { head: numbered }),
      /blocker/,
    ],
    ["no findings table", review("", { head: "" }), /no findings table/],
    ["a second findings table", `${major}\n## Round 2\n\n${HEAD}${row("blocker", "open")}`, /more than one/],
    [
      "a second table with other columns",
      `${major}\n## Later\n\n| Severity | Where |\n| --- | --- |\n| blocker | x |\n`,
      /more than one/,
    ],
    [
      "criteria not met in prose",
      review(row("major", "open"), { unmet: "Criterion 2 is not met." }),
      /plain list/,
    ],
    ["criteria not met in a table", review(row("major", "open"), { unmet: "| 2 | no test |" }), /plain list/],
    ["another heading for them", major.replace("## Criteria not met", "## Not met"), /plain list/],
    ["a major without a place", review(row("major", "open", " ")), /no location/],
    ["requested changes nothing explains", review(row("minor", "open")), /names no open major/],
  ])("asks for another review after %s", (_, last, why) => {
    expect(gaps(last, confirm(fix()))).toEqual([expect.stringMatching(why)]);
  });

  it.each<[string, string, RegExp]>([
    ["for another commit", confirm(fix()).replace("aaaaaaaa", "cccccccc"), /does not name a commit/],
    ["silent about the design", confirm(fix()).replace("Design: unchanged\n", ""), /Design: unchanged/],
    ["with a changed design", confirm(fix()).replace("unchanged", "unchanged, but the API"), /Design/],
    ["without a row", confirm(), /lists no fix/],
    [
      "with only a numbered header",
      confirm().replace("| Finding", "| # | Finding").replace("| ---", "| --- | ---"),
      /lists no fix/,
    ],
    [
      "for another finding",
      confirm(fix("`b.ts:9`"), fix("`c.ts`")),
      /no row of its own for the open major at a\.ts:1/,
    ],
    ["for a place that only starts the same", confirm(fix("`a.ts:12`")), /no row of its own/],
    ["for the same line in another folder", confirm(fix("`src/a.ts:1`")), /no row of its own/],
    ["with an untested fix", confirm(fix(undefined, "not tested")), /names no test/],
    ["with an empty test", confirm(fix(undefined, "")), /names no test/],
  ])("refuses a confirmation %s", (_, confirmation, why) => {
    expect(gaps(major, confirmation)).toEqual([expect.stringMatching(why)]);
  });

  it("reads the factory's own review template", () => {
    const filled = readFileSync("factory/templates/review.md", "utf8")
      .replace("Round: <n>", "Round: 2")
      .replace("approve | changes-requested", "changes-requested")
      .replace("blocker / major / minor", "major")
      .replace("open / fixed", "open")
      .replace("- <criterion>: <what is missing>", "- None");
    expect(gaps(filled, confirm(fix("path:line")))).toEqual([]);
  });
});

describe("newestReview", () => {
  const one = review("", { round: 1 });
  const two = review("", { round: 2 });
  const three = review("", { round: 3 });

  it("finds the newest round, also in a file of its own", () => {
    expect(newestReview({ "review-1.md": two }, "1", ["1"])).toBe(two);
    expect(newestReview({ "review-1.md": two, "review-1-round3.md": three }, "1", ["1"])).toBe(three);
    expect(newestReview({ "review-1.md": two, "review-3.md": three }, "1", ["1"])).toBe(three);
  });

  it("leaves other tasks out, and does not guess between two files of one round", () => {
    expect(newestReview({ "review-1.md": one, "review-2.md": two }, "1", ["1", "2"])).toBe(one);
    expect(newestReview({ "review-1.md": two, "review.md": two }, "1", ["1"])).toBeUndefined();
    expect(newestReview({ "review-1.md": two, "review-1b.md": "Third round" }, "1", ["1"])).toBeUndefined();
    expect(newestReview({}, "1", ["1"])).toBeUndefined();
  });
});
