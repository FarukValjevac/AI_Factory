import { expect, it } from "vitest";
import { helperCost, renderCosts } from "./job-cost.js";

const jobs = "/h/projects/app/jobs";
const line = (type: string, second: number, message: object) =>
  JSON.stringify({ type, timestamp: new Date(second * 1000).toISOString(), message });
const usage = { input_tokens: 1_000_000, output_tokens: 100_000 };
const log = (prompt: string) =>
  [
    line("user", 0, { content: prompt }),
    line("assistant", 60, {
      id: "m1",
      model: "claude-opus-5-6",
      usage,
      content: [{ type: "tool_use", id: "a" }],
    }),
    line("assistant", 60, {
      id: "m1",
      model: "claude-opus-5-6",
      usage,
      content: [{ type: "tool_use", id: "b" }],
    }),
    line("user", 120, { content: [{ type: "tool_result", tool_use_id: "a" }] }),
    line("user", 180, { content: [{ type: "tool_result", tool_use_id: "b" }] }),
    "not json",
  ].join("\n");

it("counts a call once, side-by-side tools once, and finds the job", () => {
  const c = helperCost(
    log(`Review task 1. Job folder: ${jobs}/97.`),
    { agentType: "factory:reviewer" },
    jobs,
  );
  expect(c).toMatchObject({
    job: "97",
    role: "reviewer",
    minutes: 3,
    toolMinutes: 2,
    outputTokens: 100_000,
    peakContext: 1_000_000,
  });
  expect(c?.costUsd).toBeCloseTo(6);
});

it("does not count the time until a helper is called again", () => {
  const again = [log(`${jobs}/97`), line("user", 3780, { content: "Fix it" }), line("assistant", 3840, {})];
  expect(helperCost(again.join("\n"), {}, jobs)?.minutes).toBe(4);
});

it("leaves out helpers of no job or another project", () => {
  expect(helperCost(log("Look something up"), {}, jobs)).toBeUndefined();
  expect(helperCost(log("Job folder: /h/projects/app2/jobs/97"), {}, jobs)).toBeUndefined();
});

it("adds up per job and per helper", () => {
  const c = helperCost(log(`${jobs}/97 x`), { description: "Review" }, jobs)!;
  expect(renderCosts([c, { ...c, job: "98" }])).toMatch(
    /\| 97 \| 1 \| 3\.0 \| 2\.0 \| 1000k \| \$6\.00 \|[\s\S]*Total \| 2 \| 6\.0/,
  );
  expect(renderCosts([c], "97")).toContain("| helper: Review | claude-opus-5-6 |");
  expect(renderCosts([c], "5")).toBe("No helpers found for job 5.");
});
