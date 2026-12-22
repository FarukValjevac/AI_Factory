import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { estimateCost, findCacheBreaks, parseStream, totalsByAgent, type CallUsage } from "./stream.js";

// A real run (sanitized): the lead on Haiku spawns one general-purpose subagent; a background
// notification adds a second result event.
const recorded = readFileSync(join(import.meta.dirname, "__fixtures__", "subagent-run.jsonl"), "utf8");

describe("parseStream on a recorded run", () => {
  const { calls, result } = parseStream(recorded, { lead: "high" });

  it("counts each API call once, even when it spans several events", () => {
    expect(calls).toHaveLength(4);
  });

  it("attributes subagent calls to the subagent type", () => {
    expect(calls.filter((c) => c.agent === "general-purpose")).toHaveLength(1);
    expect(calls.filter((c) => c.agent === "lead")).toHaveLength(3);
    expect(calls.find((c) => c.agent === "lead")?.effort).toBe("high");
  });

  it("uses the last result and makes the call costs add up to its total", () => {
    expect(result?.total_cost_usd).toBeCloseTo(0.0076138, 6);
    expect(calls.reduce((s, c) => s + c.costUsd, 0)).toBeCloseTo(0.0076138, 6);
  });

  it("sums per agent", () => {
    const t = totalsByAgent(calls);
    expect(t.lead?.calls).toBe(3);
    expect(t["general-purpose"]?.cacheRead).toBe(0);
  });

  it("does not flag a healthy run", () => {
    expect(findCacheBreaks(calls)).toEqual([]);
  });
});

describe("estimateCost", () => {
  it("prices cache reads far below uncached input", () => {
    const read = estimateCost("claude-opus-5-5", { cache_read_input_tokens: 1_000_000 });
    const fresh = estimateCost("claude-opus-5-5", { input_tokens: 1_000_000 });
    expect(read).toBeCloseTo(0.2);
    expect(fresh).toBeCloseTo(4);
  });

  it("prices a new version like the current one of its family", () => {
    expect(estimateCost("claude-opus-5-6", { input_tokens: 1_000_000 })).toBeCloseTo(4);
    expect(estimateCost("claude-haiku-5-5", { input_tokens: 1_000_000 })).toBeCloseTo(0.1);
  });

  it("is zero for an unknown model rather than a guess", () => {
    expect(estimateCost("some-other-model", { input_tokens: 1000 })).toBe(0);
  });
});

describe("findCacheBreaks", () => {
  const call = (instance: string, cacheRead: number, agent = "lead"): CallUsage => ({
    agent,
    instance,
    model: "claude-opus-5-5",
    input: 10,
    output: 10,
    cacheRead,
    cacheCreation: 5000,
    costUsd: 0,
  });

  it("fires when a conversation reads no cache for 3 calls in a row after its first", () => {
    expect(findCacheBreaks([call("lead", 0), call("lead", 0), call("lead", 0), call("lead", 0)])).toEqual([
      "lead",
    ]);
  });

  it("ignores the first call of each subagent run, which writes the cache", () => {
    const runs = ["t1", "t2", "t3", "t4"].flatMap((id) => [
      call(id, 0, "implementer"),
      call(id, 9000, "implementer"),
    ]);
    expect(findCacheBreaks(runs)).toEqual([]);
  });

  it("resets after a cache read", () => {
    expect(
      findCacheBreaks([call("lead", 0), call("lead", 0), call("lead", 0), call("lead", 1), call("lead", 0)]),
    ).toEqual([]);
  });
});
