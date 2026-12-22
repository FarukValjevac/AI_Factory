import { describe, expect, it } from "vitest";
import { fakeProvider } from "../models/fake.js";
import { CAPABILITIES, parseRegistry } from "../models/registry.js";
import { existsSync, readFileSync } from "node:fs";
import {
  capabilityScorecard,
  CaseSchema,
  detectLanguage,
  grade,
  loadCases,
  recordScores,
  runCases,
  scoreModels,
} from "./capability.js";

describe("scorecards", () => {
  const r = (model: string, pass: boolean, costUsd: number, ms: number) => ({
    id: "s01-x",
    model,
    pass,
    fails: pass ? [] : ["missing: y"],
    costUsd,
    ms,
    answer: "",
  });
  const results = [r("a/one", true, 0.001, 100), r("a/one", false, 0.003, 300), r("b/two", true, 0.002, 50)];

  it("scores each model: pass rate, cost and latency, and lists the failures", () => {
    expect(scoreModels(results)).toEqual([
      { model: "a/one", passed: 1, cases: 2, score: 0.5, costUsd: 0.004, avgMs: 200 },
      { model: "b/two", passed: 1, cases: 1, score: 1, costUsd: 0.002, avgMs: 50 },
    ]);
    const card = capabilityScorecard("summaries", "run-1", "2026-01-02", results);
    expect(card).toContain("| a/one | 1/2 | 0.50 | $0.0040 | $0.00200 | 200 ms |");
    expect(card).toContain("- a/one `s01-x`: missing: y");
  });

  it("records the latest score in the registry and keeps it valid, comments included", () => {
    const text = readFileSync("factory/models.yml", "utf8");
    const id = parseRegistry(text).find((m) => m.capabilities.includes("summaries"))!.id;
    const scores = [{ model: id, passed: 9, cases: 10, score: 0.9, costUsd: 0, avgMs: 1 }];
    const first = recordScores(text, "summaries", scores, "old", "2026-01-01");
    const { text: out, unknown } = recordScores(
      first.text,
      "summaries",
      [
        { ...scores[0]!, score: 0.8 },
        { ...scores[0]!, model: "x/unknown" },
      ],
      "new",
      "2026-01-02",
    );
    expect(unknown).toEqual(["x/unknown"]);
    expect(parseRegistry(out).find((m) => m.id === id)!.evals.summaries).toEqual({
      score: 0.8,
      date: "2026-01-02",
      run: "new",
    });
    expect(out.split("\n").slice(0, 5)).toEqual(text.split("\n").slice(0, 5));
  });
});

const kase = (grade: object, extra: object = {}) =>
  CaseSchema.parse({
    id: "t01-x",
    capability: "translation",
    instruction: "Do it.",
    input: "Hi.",
    grade,
    ...extra,
  });

describe("grade", () => {
  it("checks facts with alternatives, forbidden words, verbatim text, length and language", () => {
    const c = kase({
      must_contain: [["Speichern", "gesichert"], "3"],
      must_not_contain: ["save"],
      verbatim: ["{name}"],
      max_words: 12,
      max_lines: 1,
      language: "de",
    });
    expect(grade(c, "Hallo {name}, Sie haben 3 Dateien, die nicht gesichert sind.")).toEqual([]);
    expect(grade(c, "Hello {NAME}, save the 2 files\nnow")).toEqual([
      "missing: Speichern | gesichert",
      "missing: 3",
      "contains: save",
      "not kept verbatim: {name}",
      "2 lines, at most 1",
      "language en, expected de",
    ]);
  });

  it("detects English and German from common words", () => {
    expect(detectLanguage("The file is saved and the job is done.")).toBe("en");
    expect(detectLanguage("Die Datei ist gespeichert und der Auftrag ist fertig.")).toBe("de");
    expect(detectLanguage("OK 42")).toBeUndefined();
  });
});

describe("runCases", () => {
  it("runs the summaries example set offline on the fake provider", async () => {
    const cases = loadCases("evals", "summaries").slice(0, 2);
    const provider = fakeProvider([
      {
        match: "job 418",
        reply:
          "Job 418 stopped: npm run check failed.\nNames with a comma are not quoted in the CSV.\nCost $2.41.",
      },
    ]);
    const { results, stopped } = await runCases(cases, ["fake/a"], provider);
    expect(stopped).toBe(false);
    expect(results.map((r) => [r.id, r.pass])).toEqual([
      ["s01-red-ci-run", true],
      ["s02-green-run", false],
    ]);
  });

  it("asks the judge only when the checks pass, and stops at the spend cap", async () => {
    const c = kase({}, { rubric: "polite" });
    const provider = {
      name: "p",
      chat: async () => ({ text: "x", model: "m", input: 1, output: 1, cacheRead: 0, costUsd: 0.2 }),
    };
    const judged: string[] = [];
    const judge = async (_: unknown, a: string) => (judged.push(a), false);
    const { results, stopped } = await runCases([c, c, c], ["m"], provider, { judge, maxUsd: 0.3 });
    expect(stopped).toBe(true);
    expect(results).toHaveLength(2);
    expect(results[0]!.fails).toEqual(["judge: rubric not met"]);
    expect(judged).toHaveLength(2);
  });

  it("loads every committed set", () => {
    for (const cap of CAPABILITIES)
      if (existsSync(`evals/capabilities/${cap}`)) expect(loadCases("evals", cap).length).toBeGreaterThan(0);
  });
});

describe("the summaries and translation sets", () => {
  for (const cap of ["summaries", "translation"] as const)
    it(`${cap}: at least 10 cases, each with a reference answer that passes its checks`, () => {
      const cases = loadCases("evals", cap);
      expect(cases.length).toBeGreaterThanOrEqual(10);
      for (const c of cases) expect([c.id, grade(c, c.reference ?? "")]).toEqual([c.id, []]);
    });

  it("hold no local paths or keys", () => {
    const text = (["summaries", "translation"] as const)
      .flatMap((cap) => loadCases("evals", cap))
      .map((c) => JSON.stringify(c))
      .join("\n");
    expect(text).not.toMatch(/\/Users\/|\/home\/|sk-[\w-]{10,}|ghp_\w+|@[\w-]+\.(com|de)\b/);
  });
});
