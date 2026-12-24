import { describe, expect, it } from "vitest";
import { limitsReached, resetTime } from "./plan.js";

const levels = [
  { label: "Current session", percent: 20 },
  { label: "Current week (all models)", percent: 90 },
  { label: "Current week (Fable)", percent: 100 },
];

describe("limitsReached", () => {
  it("counts a model's own limit only when the job uses that model", () => {
    expect(limitsReached(levels, 90, ["opus", "haiku"]).map((l) => l.label)).toEqual([
      "Current week (all models)",
    ]);
    expect(limitsReached(levels, 95, ["opus", "fable"]).map((l) => l.label)).toEqual([
      "Current week (Fable)",
    ]);
    expect(limitsReached([], 90, ["opus"])).toEqual([]);
  });
});

describe("resetTime", () => {
  // Local time, as Claude Code prints it.
  const now = new Date(2026, 11, 28, 15, 30);
  it.each<[string, Date | undefined]>([
    ["Dec 29 at 4pm", new Date(2026, 11, 29, 16)],
    ["Jan 2, 3:10am (Europe/Vienna)", new Date(2027, 0, 2, 3, 10)],
    ["4pm", new Date(2026, 11, 28, 16)],
    ["3:30pm", new Date(2026, 11, 28, 15, 30)],
    ["12am", new Date(2026, 11, 29, 0)],
    ["3:10am", new Date(2026, 11, 29, 3, 10)],
    ["16:45", new Date(2026, 11, 28, 16, 45)],
    ["Dec 27 at 4pm", undefined],
    ["soon", undefined],
    ["5 hours", undefined],
  ])("reads %s", (text, at) => expect(resetTime(text, now)).toEqual(at));
});
