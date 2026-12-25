import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { confirmationGaps, newestReview } from "./confirm.js";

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
    ["for another finding", confirm(fix("`b.ts:9`"), fix("`c.ts`")), /no row for the open major at a\.ts:1/],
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
    expect(newestReview({}, "1", ["1"])).toBeUndefined();
  });
});
