import { describe, expect, it } from "vitest";
import { CardSchema } from "../decisions/card.js";
import { loadAblationConfig } from "./ablate.js";
import type { TaskResult } from "./run.js";
import { armRun, trialCard, trialVerdict, type ArmRun } from "./trial.js";

const config = { min_effect: 0.05, trial: { min_intervention_effect: 0.1, max_cost_increase: 0.2 } };
const run = (passRate: number, interventionsPerTask = 0.5, costPerTaskUsd = 1): ArmRun => ({
  passRate,
  interventionsPerTask,
  costPerTaskUsd,
});
const three = (r: ArmRun) => [r, r, r];

describe("trialVerdict", () => {
  it("keeps a role that raises the pass rate beyond noise within the cost limit", () => {
    const v = trialVerdict("scout", three(run(0.6)), three(run(0.8, 0.5, 1.1)), config);
    expect(v.verdict).toBe("keep");
    expect(v.reasons[0]).toMatch(/higher beyond noise/);
  });

  it("keeps a role that cuts owner decisions beyond noise", () => {
    expect(trialVerdict("pm", three(run(0.7, 1)), three(run(0.7, 0.4)), config).verdict).toBe("keep");
  });

  it("drops a role with no measurable effect", () => {
    const v = trialVerdict("scout", [run(0.6), run(1.0)], [run(0.7), run(0.95)], config);
    expect(v.verdict).toBe("drop");
    expect(v.reasons[0]).toMatch(/no change/);
  });

  it("drops a role that helps but costs more than the limit", () => {
    const v = trialVerdict("tester", three(run(0.6)), three(run(0.8, 0.5, 1.5)), config);
    expect(v.verdict).toBe("drop");
    expect(v.costIncrease).toBeCloseTo(0.5);
    expect(v.reasons[2]).toMatch(/too costly/);
  });

  it("drops a role that cuts decisions but lowers the pass rate", () => {
    expect(trialVerdict("pm", three(run(0.8, 1)), three(run(0.6, 0.2)), config).verdict).toBe("drop");
  });

  it("allows a cheaper role and handles a zero-cost baseline", () => {
    expect(
      trialVerdict("scout", three(run(0.6)), three(run(0.8, 0.5, 0.5)), config).costIncrease,
    ).toBeCloseTo(-0.5);
    expect(trialVerdict("x", three(run(0.6, 0.5, 0)), three(run(0.8, 0.5, 1)), config).verdict).toBe("drop");
  });

  it("needs runs in both arms", () => {
    expect(() => trialVerdict("x", [], [run(1)], config)).toThrow(/at least one run/);
  });

  it("reads its thresholds from factory/ablation.yml", () => {
    const repo = loadAblationConfig(process.cwd());
    expect(repo.trial.max_cost_increase).toBeGreaterThan(0);
    expect(trialVerdict("scout", three(run(0.5)), three(run(0.9)), repo).verdict).toBe("keep");
  });
});

describe("armRun", () => {
  it("turns task results into pass rate, decisions and cost per task", () => {
    const result = (passed: boolean, interventions: number, costUsd: number) =>
      ({
        id: "t",
        category: "bug",
        protected: false,
        passed,
        checks: [],
        usage: { ok: true, costUsd, inputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 },
        interventions,
      }) as unknown as TaskResult;
    expect(armRun([result(true, 1, 1), result(false, 0, 3)])).toEqual({
      passRate: 0.5,
      interventionsPerTask: 0.5,
      costPerTaskUsd: 2,
    });
  });
});

describe("trialCard", () => {
  it("asks the owner as agent_or_skill_change, recommending the verdict", () => {
    const keep = trialCard(trialVerdict("code-scout", three(run(0.6)), three(run(0.8)), config), 3);
    expect(CardSchema.parse(keep).event).toBe("agent_or_skill_change");
    expect(keep.options[keep.recommended ?? -1]?.label).toBe("Activate code-scout");
    const drop = trialCard(trialVerdict("code-scout", three(run(0.6)), three(run(0.6)), config), 3);
    expect(drop.options[drop.recommended ?? -1]?.label).toBe("Keep in library (inactive)");
  });
});
