import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  criteriaOutcome,
  criteriaRule,
  parseCriteria,
  readCriteriaReport,
  tickBody,
  unmetComment,
} from "./criteria.js";

const BODY = `Intro text.

## Acceptance criteria
- [ ] Export as CSV
- [x] Already done
* [ ] Quotes are escaped
- [ ] Works for 10k rows

Not a box: [ ] here`;

describe("acceptance criteria of an issue", () => {
  it("parses checkboxes in order", () => {
    expect(parseCriteria(BODY)).toEqual([
      { n: 1, text: "Export as CSV", checked: false },
      { n: 2, text: "Already done", checked: true },
      { n: 3, text: "Quotes are escaped", checked: false },
      { n: 4, text: "Works for 10k rows", checked: false },
    ]);
  });

  it("ticks only the given boxes and keeps everything else", () => {
    const out = tickBody(BODY, [1, 3]);
    expect(out).toContain("- [x] Export as CSV");
    expect(out).toContain("* [x] Quotes are escaped");
    expect(out).toContain("- [ ] Works for 10k rows");
    expect(out).toContain("Not a box: [ ] here");
    expect(out.split("\n")).toHaveLength(BODY.split("\n").length);
  });

  it("ticks met ones, notes unmet ones and reports what was not reported", () => {
    const o = criteriaOutcome(BODY, [
      { n: 1, met: true, evidence: "export.test.ts" },
      { n: 2, met: true, evidence: "already" },
      { n: 3, met: false, evidence: "newlines inside quotes not handled" },
    ]);
    expect(o.tick).toEqual([1]);
    expect(o.unmet).toEqual([
      { n: 3, text: "Quotes are escaped", note: "newlines inside quotes not handled" },
    ]);
    expect(o.unreported.map((c) => c.n)).toEqual([4]);
    expect(o.summary).toEqual([
      "Not met: 3. Quotes are escaped (newlines inside quotes not handled)",
      "Not reported: 4. Works for 10k rows",
    ]);
    expect(unmetComment(o.unmet)).toBe(
      "Not met yet:\n- Quotes are escaped: newlines inside quotes not handled",
    );
    expect(unmetComment([])).toBeUndefined();
  });

  it("says so when the report is missing or unreadable, and is silent when nothing is open", () => {
    expect(criteriaOutcome(BODY, undefined).summary[0]).toMatch(/not reported \(no criteria.json\): 3 left/);
    expect(criteriaOutcome(BODY, "invalid").summary[0]).toMatch(/could not be read/);
    expect(criteriaOutcome("no boxes", undefined).summary).toEqual([]);
  });

  it("reads the report from the job notes", () => {
    const dir = mkdtempSync(join(tmpdir(), "crit-"));
    expect(readCriteriaReport(dir)).toBeUndefined();
    writeFileSync(join(dir, "criteria.json"), '[{"n":1,"met":true,"evidence":"a test"}]');
    expect(readCriteriaReport(dir)).toEqual([{ n: 1, met: true, evidence: "a test" }]);
    writeFileSync(join(dir, "criteria.json"), '[{"n":0}]');
    expect(readCriteriaReport(dir)).toBe("invalid");
    mkdirSync(join(dir, "x"));
    expect(criteriaRule(dir)).toContain(join(dir, "criteria.json"));
  });
});
