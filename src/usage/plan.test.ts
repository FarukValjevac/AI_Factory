import { describe, expect, it } from "vitest";
import { limitsReached } from "./plan.js";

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
