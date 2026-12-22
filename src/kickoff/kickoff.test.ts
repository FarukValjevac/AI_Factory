import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { DecisionResult } from "../decisions/card.js";
import {
  KICKOFF_FILE,
  kickoffBatches,
  loadQuestions,
  openQuestions,
  readAnswers,
  recordAnswer,
  runKickoff,
  type KickoffQuestion,
} from "./kickoff.js";

const shipped = () => loadQuestions(resolve("factory"));
const tmp = () => mkdtempSync(join(tmpdir(), "kickoff-"));
const at = "2026-12-18T10:00:00Z";

describe("kickoff questions", () => {
  it("ships a checklist where every question has options and a recommendation", () => {
    const qs = shipped();
    expect(qs.map((q) => q.id)).toEqual(
      expect.arrayContaining([
        "stack",
        "hosting",
        "login",
        "privacy",
        "budget",
        "quality",
        "approvals",
        "license",
      ]),
    );
    for (const q of qs) {
      expect(q.options.length).toBeGreaterThan(0);
      expect(q.recommended).toBeDefined();
      expect(q.event).toBe("project_kickoff");
    }
  });

  it("prefers the project's own questions and falls back to the CLI's", () => {
    const root = tmp();
    expect(() => loadQuestions(root)).toThrow(/no kickoff questions/);
    expect(loadQuestions(root, resolve("factory")).length).toBe(shipped().length);
    mkdirSync(join(root, "templates"), { recursive: true });
    writeFileSync(
      join(root, "templates", "kickoff.yml"),
      "questions:\n  - id: stack\n    title: Stack?\n    context: c\n    options: [{ label: TS }]\n",
    );
    expect(loadQuestions(root, resolve("factory")).map((q) => q.id)).toEqual(["stack"]);
  });
});

describe("answers", () => {
  it("records, replaces and reads answers; only unanswered questions stay open", () => {
    const root = tmp();
    const qs = shipped();
    expect(openQuestions(root, qs)).toHaveLength(qs.length);
    recordAnswer(root, qs[1]!, "TypeScript, Next.js + Postgres", "session", "2026-12-18");
    recordAnswer(root, qs[1]!, "Python\n with   FastAPI", "telegram", "2026-12-19");
    expect(readAnswers(root).get(qs[1]!.id)).toBe("Python with FastAPI");
    expect(readFileSync(join(root, KICKOFF_FILE), "utf8").match(/\*\*stack\*\*/g)).toHaveLength(1);
    expect(openQuestions(root, qs)).toHaveLength(qs.length - 1);
    recordAnswer(root, qs[0]!, "An app", "session", "2026-12-18");
    expect(readFileSync(join(root, KICKOFF_FILE), "utf8")).toMatch(
      /here\.\n\n- \*\*stack\*\*.*\n- \*\*purpose\*\*.*\n$/,
    );
    expect(() => recordAnswer(root, qs[0]!, "  ", "session", "2026-12-18")).toThrow(/empty/);
  });
});

describe("runKickoff", () => {
  const two = (): KickoffQuestion[] => shipped().filter((q) => q.id === "stack" || q.id === "license");

  it("asks only open questions and keeps option details and free-text replies", async () => {
    const root = tmp();
    recordAnswer(root, two()[1]!, "MIT", "session", "2026-12-18");
    const asked: string[] = [];
    const logged: string[] = [];
    const r = await runKickoff(root, two(), {
      ask: async (q) => {
        asked.push(q.id);
        return { status: "answered", option: q.options[0]!.label, index: 0, by: 1, at };
      },
      log: (q) => logged.push(q.id),
      day: () => "2026-12-18",
    });
    expect(r).toEqual({ status: "complete", answered: ["stack"], open: [] });
    expect(asked).toEqual(["stack"]);
    expect(logged).toEqual(["stack"]);
    expect(readAnswers(root).get("stack")).toMatch(/^TypeScript, Next.js \+ Postgres \(Full stack/);

    const root2 = tmp();
    await runKickoff(root2, two(), {
      ask: async () => ({ status: "discuss", text: "Go + SQLite please", by: 1, at }),
      log: () => undefined,
      day: () => "2026-12-18",
    });
    expect(readAnswers(root2).get("stack")).toBe("Go + SQLite please");
  });

  it("asks several questions per message, records each answer and stops after a batch that pauses", async () => {
    const qs = shipped();
    const batches = kickoffBatches(qs);
    expect(batches.flat().map((q) => q.id)).toEqual(qs.map((q) => q.id));
    expect(batches.every((b) => b.length <= 4)).toBe(true);
    for (const b of batches) if (b.some((q) => q.examples?.length || q.diagram)) expect(b).toHaveLength(1);

    const root = tmp();
    const asked: string[][] = [];
    const r = await runKickoff(root, qs, {
      ask: async (q) => (
        asked.push([q.id]),
        { status: "answered", option: q.options[0]!.label, index: 0, by: 1, at }
      ),
      askBatch: async (b) => {
        asked.push(b.map((q) => q.id));
        return b.map((q, i): DecisionResult =>
          asked.length === 2 && i === 1
            ? { status: "later", by: 1, at }
            : { status: "answered", option: q.options[0]!.label, index: 0, by: 1, at },
        );
      },
      log: () => undefined,
      day: () => "2026-12-18",
    });
    expect(r.status).toBe("paused");
    expect(asked).toHaveLength(2);
    // The rest of the paused batch was still recorded; only the postponed question stays open.
    expect(r.answered).toEqual([...asked[0]!, ...asked[1]!.filter((_, i) => i !== 1)]);
    expect(r.open).toContain(asked[1]![1]);
  });

  it("pauses on a timeout or Later and never picks an option", async () => {
    for (const result of [
      { status: "paused", reason: "timeout", at },
      { status: "later", by: 1, at },
    ] as DecisionResult[]) {
      const root = tmp();
      const r = await runKickoff(root, two(), {
        ask: async () => result,
        log: () => undefined,
        day: () => "2026-12-18",
      });
      expect(r).toEqual({ status: "paused", answered: [], open: ["stack", "license"] });
      expect(readAnswers(root).size).toBe(0);
    }
  });
});
