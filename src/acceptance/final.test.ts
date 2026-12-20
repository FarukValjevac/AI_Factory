import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CardSchema } from "../decisions/card.js";
import { criteriaOutcome, parseCriteria } from "../jobs/criteria.js";
import { AcceptanceSchema } from "./acceptance.js";
import { evidenceLines, finalAcceptance, mergeCard, type FinalOptions } from "./final.js";

let root: string;
let holdout: string;
const git = (...a: string[]) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8" }).trim();
const commit = (m: string) => git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qam", m);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "final-project-"));
  holdout = mkdtempSync(join(tmpdir(), "final-holdout-"));
  writeFileSync(join(root, "total.mjs"), "export const total = (a, b) => a - b;\n");
  writeFileSync(
    join(root, "check.mjs"),
    'import { total } from "./total.mjs"; process.exit(total(5, 3) === 2 ? 0 : 1);\n',
  );
  git("init", "-q", "-b", "main");
  git("add", ".");
  commit("init");
  git("switch", "-q", "-c", "job");
  writeFileSync(
    join(holdout, "h.mjs"),
    'import { total } from "../total.mjs"; process.exit(total(1, 1) === 0 ? 0 : 1);\n',
  );
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(holdout, { recursive: true, force: true });
});

const body = "- [ ] totals are right\n- [x] already there";
const options = (over: Partial<FinalOptions> = {}): FinalOptions => {
  const crit = criteriaOutcome(body, [{ n: 1, met: true, evidence: "check.mjs" }]);
  const boxes = parseCriteria(body);
  return {
    root,
    sha: git("rev-parse", "HEAD"),
    base: "main",
    link: [],
    check: "node check.mjs",
    holdout: {
      dir: holdout,
      cfg: AcceptanceSchema.parse({
        scenarios: [
          {
            id: "zero",
            why: "equal amounts net to zero",
            touches: ["total.mjs"],
            files: { "h.mjs": "h/h.mjs" },
            command: "node h/h.mjs",
          },
        ],
      }),
    },
    criteria: { ...crit, total: boxes.length, alreadyTicked: 1 },
    ...over,
  };
};

describe("final acceptance", () => {
  it("passes a good change: tests, touched hidden scenarios and criteria", () => {
    writeFileSync(join(root, "total.mjs"), "export const total = (a, b) => a - b; // tidy\n");
    commit("job");
    const evidenceDir = join(holdout, "..", `final-evidence-${Date.now()}`);
    const r = finalAcceptance(
      options({ sha: git("rev-parse", "HEAD"), evidenceDir, criteriaFile: "/h/jobs/42/criteria.json" }),
    );
    // every pass points to a file written during its check
    expect(readFileSync(r.tests.evidence as string, "utf8")).toMatch(/^\$ node check.mjs\nexit 0/);
    expect(readFileSync(join(r.hidden.evidence as string, "zero.log"), "utf8")).toContain("exit 0");
    expect(r.criteria.evidence).toBe("/h/jobs/42/criteria.json");
    expect(JSON.parse(readFileSync(r.evidence as string, "utf8")).passed).toBe(true);
    expect(r).toMatchObject({
      passed: true,
      tests: { status: "pass" },
      hidden: { status: "pass", ran: 1 },
      criteria: { met: 2, total: 2, open: [] },
    });
    expect(evidenceLines(r)).toEqual([
      expect.stringMatching(/^Tests on a fresh copy: pass \(\d+ s\)$/),
      "Hidden scenarios: 1/1 pass",
      "Criteria: 2/2 met",
    ]);
  });

  it("fails on red tests, a failed scenario or an open criterion", () => {
    writeFileSync(join(root, "total.mjs"), "export const total = (a, b) => b - a;\n");
    commit("job: wrong");
    const r = finalAcceptance(options({ sha: git("rev-parse", "HEAD") }));
    expect(r.passed).toBe(false);
    expect(r.tests.status).toBe("fail");
    const open = finalAcceptance(
      options({
        criteria: { ...criteriaOutcome(body, undefined), total: 2, alreadyTicked: 1 },
        check: undefined,
        holdout: undefined,
      }),
    );
    expect(open).toMatchObject({
      passed: false,
      tests: { status: "skipped" },
      hidden: { status: "not_configured" },
    });
    expect(evidenceLines(open)[2]).toBe("Criteria: 1/2 met; open: 1. totals are right");
  });

  it("builds one valid merge card that recommends by the result", () => {
    const r = finalAcceptance(options());
    const card = CardSchema.parse(
      mergeCard(
        { number: 42, title: "CSV export" },
        { number: 7, url: "https://github.com/o/r/pull/7" },
        r,
        3.2,
      ),
    );
    expect(card).toMatchObject({ event: "merge_to_main", recommended: 0 });
    expect(card.options.map((o) => o.label)).toEqual(["Merge", "Not yet"]);
    expect(card.context).toContain("Job cost: $3.20");
    const bad = { ...r, passed: false };
    expect(
      mergeCard(
        { number: 42, title: "x".repeat(200) },
        { number: 7, url: "https://github.com/o/r/pull/7" },
        bad,
        1,
      ).recommended,
    ).toBe(1);
  });
});
