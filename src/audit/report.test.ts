import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CardSchema, type DecisionResult } from "../decisions/card.js";
import {
  applyPick,
  auditDone,
  checkFindings,
  hasExistingCode,
  skipAudit,
  FACTORY_WORDS,
  issueText,
  parseNumbers,
  pickCard,
  pickFindings,
  rank,
  renderReport,
  type Ranked,
} from "./report.js";
import type { Finding } from "./review.js";
import type { Checked } from "./verify.js";

const f = (
  title: string,
  impact: Finding["impact"],
  effort: Finding["effort"],
  area = "architecture",
): Checked => ({
  area,
  title,
  evidence: `evidence for ${title}`,
  files: [],
  impact,
  effort,
  source: "review",
});

describe("rank", () => {
  it("orders by impact against effort, measured checks first on ties", () => {
    const checks = checkFindings([
      { id: "lint", area: "build", status: "fail", detail: "3 errors" },
      { id: "test", area: "tests", status: "pass", detail: "" },
      { id: "todos", area: "maintenance", status: "info", detail: "" },
    ]);
    const r = rank([
      ...checks.map((c) => ({ ...c, source: "check" as const })),
      f("Big module", "high", "large"),
      f("Unchecked input", "high", "small", "security"),
    ]);
    expect(r.map((x) => [x.n, x.title, x.source])).toEqual([
      [1, "Unchecked input", "review"],
      [2, "Lint errors", "check"],
      [3, "Big module", "review"],
    ]);
    const md = renderReport(r, { commit: "abc", visibility: "public" });
    expect(md).toContain("## security\n\n### 1. Unchecked input");
    expect(md).toContain("Repository: public. Everyone can read this repository's issues");
    expect(md).toContain("1. 🔒 Unchecked input");
    expect(md).toContain("- Impact: medium · Effort: small · Source: check");
  });
});

describe("picking", () => {
  const ranked = rank([
    f("A", "high", "small"),
    f("B", "high", "small"),
    f("C", "low", "small"),
    f("D", "low", "large"),
  ]);

  it("reads numbers from a free-text answer", () => {
    expect(parseNumbers("1, 4 and 9", ranked)).toEqual([1, 4]);
    expect(parseNumbers("all", ranked)).toEqual([1, 2, 3, 4]);
  });

  it("asks once with a valid card, creates issues only for the picks and records them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-pick-"));
    writeFileSync(join(dir, "findings.json"), JSON.stringify(ranked));
    const created: string[] = [];
    const answer: DecisionResult = { status: "discuss", text: "2 4", by: 1, at: "t" };
    const r = await pickFindings(dir, {
      ask: async (card) => (CardSchema.parse(card), answer),
      log: () => undefined,
      createIssue: (title) => (created.push(title), `https://github.com/o/r/issues/${created.length}`),
      visibility: "public",
    });
    expect(created).toEqual(["B", "D"]);
    expect(r).toMatchObject({ status: "picked", picked: [2, 4] });
    expect(JSON.parse(readFileSync(join(dir, "picks.json"), "utf8")).issues).toHaveLength(2);
  });

  it("keeps security findings out of issues others can read until the owner chooses to publish them", () => {
    const found = rank([f("Weak login", "high", "small", "security"), f("B", "low", "small")]);
    const make = () => {
      const dir = mkdtempSync(join(tmpdir(), "audit-pick-"));
      writeFileSync(join(dir, "findings.json"), JSON.stringify(found));
      return dir;
    };
    const created: string[] = [];
    const gh = (title: string) => `u${created.push(title)}`;
    const dir = make();
    expect(applyPick(dir, [1, 2], gh, { visibility: "public" })).toMatchObject({
      issues: [{ n: 2, title: "B", url: "u1" }],
      withheld: [{ n: 1, title: "Weak login" }],
    });
    // The later choice adds the withheld one and does not create the first again.
    const later = applyPick(dir, [1, 2], gh, { visibility: "public", publishSecurity: true });
    expect(created).toEqual(["B", "Weak login"]);
    expect([later.issues.map((i) => i.n), later.withheld]).toEqual([[2, 1], []]);
    expect(applyPick(make(), [1], gh, { visibility: "unknown" }).issues).toEqual([]);
    expect(applyPick(make(), [1], gh, { visibility: "private" }).issues).toHaveLength(1);
    const long = rank(Array.from({ length: 6 }, () => f("x".repeat(120), "high", "small", "security")));
    expect(CardSchema.parse(pickCard(long, "public")).context).toContain("🔒 findings are kept back");
  });

  it("pauses without creating anything when the owner does not answer", async () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-pick-"));
    writeFileSync(join(dir, "findings.json"), JSON.stringify(ranked));
    const r = await pickFindings(dir, {
      ask: async () => ({ status: "paused", reason: "timeout", at: "t" }),
      log: () => undefined,
      createIssue: () => {
        throw new Error("no issue expected");
      },
      visibility: "private",
    });
    expect(r.status).toBe("paused");
  });
});

describe("issueText", () => {
  it("writes plain issues and refuses factory wording", () => {
    const ok = issueText({ ...f("Unchecked input", "high", "small"), files: ["src/api.ts:12"] } as Ranked);
    expect(ok.body).toContain("- src/api.ts:12");
    expect(FACTORY_WORDS.test(ok.title + ok.body)).toBe(false);
    expect(() => issueText(f("Found by the factory audit", "low", "small"))).toThrow(/mentions the factory/);
  });

  it("uses the same words as the hygiene hook", () => {
    const hook = readFileSync(join(import.meta.dirname, "../../.claude/hooks/guard-hygiene.mjs"), "utf8");
    expect(hook).toContain(`COMMAND_TERMS =\n  /${FACTORY_WORDS.source}/i;`);
  });
});

describe("audit at kickoff", () => {
  it("treats a repository with only docs and CI as new", () => {
    expect(
      hasExistingCode(["README.md", "LICENSE", ".gitignore", ".github/workflows/ci.yml", "docs/plan.md"]),
    ).toBe(false);
    expect(hasExistingCode(["README.md", "src/index.ts"])).toBe(true);
  });

  it("is done once the owner picked or skipped", () => {
    const base = mkdtempSync(join(tmpdir(), "audit-base-"));
    expect(auditDone(base)).toBe(false);
    mkdirSync(join(base, "2026-01-01T00-00-00"));
    expect(auditDone(base)).toBe(false);
    writeFileSync(join(base, "2026-01-01T00-00-00", "picks.json"), "{}");
    expect(auditDone(base)).toBe(true);
    const other = mkdtempSync(join(tmpdir(), "audit-base-"));
    skipAudit(other, "2026-01-01");
    expect(auditDone(other)).toBe(true);
  });
});
