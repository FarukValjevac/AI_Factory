import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rank, renderReport } from "./report.js";
import { type Checked, declinedBefore, excerpts, verify } from "./verify.js";

const f = (title: string, source: Checked["source"] = "review", files: string[] = []): Checked => ({
  area: "docs",
  title,
  evidence: `about ${title}`,
  files,
  impact: "high",
  effort: "small",
  source,
});
const answer = (verdicts: unknown) =>
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    result: JSON.stringify(verdicts),
    usage: {},
  });

describe("verify", () => {
  it("drops wrong findings, keeps measured ones and marks intentional and declined ones", () => {
    let prompt = "";
    const r = verify([f("Wrong"), f("No CI", "check"), f("Real", "review", ["src/a.ts:2"]), f("Unsure")], {
      claude: (a) => {
        prompt = a[1]!;
        return answer([
          { n: 1, verdict: "wrong", reason: "it is there" },
          { n: 2, verdict: "wrong", intentional: "paused on purpose (ci.yml:4)", declined: 1 },
          { n: 3, verdict: "confirmed", intentional: null, declined: null },
          { n: 4, verdict: "unclear", declined: 9 },
        ]);
      },
      read: (file) => (file === "src/a.ts" ? "one\ntwo\nthree" : undefined),
      answers: "Licence: none",
      declined: [{ day: "2026-01-01", title: "CI is off" }],
    });
    expect(prompt).toContain("2: two");
    expect(prompt).toContain("Licence: none");
    expect(r.ok).toBe(true);
    expect(r.dropped).toEqual([{ title: "Wrong", reason: "it is there" }]);
    expect(r.findings.map((x) => [x.title, x.confirmed, x.declined])).toEqual([
      ["No CI", true, "2026-01-01"],
      ["Real", true, undefined],
      ["Unsure", false, undefined],
    ]);
    const ranked = rank(r.findings);
    expect(ranked.map((x) => x.title)).toEqual(["Real", "Unsure", "No CI"]);
    const md = renderReport(ranked, { commit: "c", visibility: "private", dropped: r.dropped });
    expect(md).toContain("- Intentional: paused on purpose (ci.yml:4)");
    expect(md).toContain("- Declined before: 2026-01-01");
    expect(md).toContain("- Not confirmed in the code");
    expect(md).toContain("- Wrong: it is there");
  });

  it("ranks a required finding first, also when it was declined or is off on purpose", () => {
    const ci = { ...f("CI is off", "check"), required: true };
    const r = verify([f("Other"), ci], {
      claude: () => answer([{ n: 2, verdict: "confirmed", intentional: "paused (ci.yml:4)", declined: 1 }]),
      read: () => undefined,
      answers: "",
      declined: [{ day: "2026-01-01", title: "No CI" }],
    });
    const ranked = rank(r.findings);
    expect(ranked[0]).toMatchObject({ title: "CI is off", intentional: "paused (ci.yml:4)" });
    expect(ranked[0]!.declined).toBeUndefined();
    expect(renderReport(ranked, { commit: "c", visibility: "private" })).toContain("[required]");
  });

  it("keeps every finding, unconfirmed, when the model gives no answer", () => {
    const r = verify([f("A")], { claude: () => "", read: () => undefined, answers: "", declined: [] });
    expect([r.ok, r.findings.map((x) => x.confirmed)]).toEqual([false, [false]]);
  });
});

describe("excerpts", () => {
  it("shows the lines around the cited one", () => {
    const text = Array.from({ length: 500 }, (_, i) => `line${i + 1}`).join("\n");
    const [e] = excerpts([f("x", "review", ["a.ts:300-310", "gone.ts"])], (p) =>
      p === "a.ts" ? text : undefined,
    );
    expect(e).toContain("300: line300");
    expect(e).not.toContain("line100\n");
  });
});

describe("declinedBefore", () => {
  it("lists what the owner saw and did not pick", () => {
    const base = mkdtempSync(join(tmpdir(), "audits-"));
    const add = (day: string, picks?: unknown) => {
      mkdirSync(join(base, day));
      writeFileSync(
        join(base, day, "findings.json"),
        JSON.stringify([
          { n: 1, title: "A" },
          { n: 2, title: "B" },
        ]),
      );
      if (picks) writeFileSync(join(base, day, "picks.json"), JSON.stringify(picks));
    };
    add("2026-01-01T00-00-00", { picked: [2] });
    add("2026-01-02T00-00-00"); // never answered
    expect(declinedBefore(base)).toEqual([{ day: "2026-01-01", title: "A" }]);
    expect(declinedBefore(join(base, "none"))).toEqual([]);
  });
});
