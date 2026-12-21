// Role trials: run the eval set with and without a new role and decide, from the numbers, whether to keep it.
// Protocol: docs/role-trials.md.
import type { Card } from "../decisions/card.js";
import { compareBeyondNoise, stats, type AblationConfig, type Stats } from "./ablate.js";
import type { TaskResult } from "./run.js";
import { score } from "./scorecard.js";

/** What one eval run (one arm, one repetition) contributes to a trial. */
export interface ArmRun {
  passRate: number;
  interventionsPerTask: number;
  costPerTaskUsd: number;
}

export function armRun(results: TaskResult[]): ArmRun {
  const s = score("trial", results);
  const n = s.tasks || 1;
  return { passRate: s.passRate, interventionsPerTask: s.interventions / n, costPerTaskUsd: s.costUsd / n };
}

export interface TrialReport {
  role: string;
  verdict: "keep" | "drop";
  /** Why, one line per metric, in plain words. */
  reasons: string[];
  passRate: { without: Stats; with: Stats };
  interventionsPerTask: { without: Stats; with: Stats };
  costPerTaskUsd: { without: Stats; with: Stats };
  /** Relative change in mean cost per task (0.1 = 10 % more with the role). */
  costIncrease: number;
}

const pct = (n: number) => `${(n * 100).toFixed(0)} %`;

/**
 * keep only when the role improves the pass rate or cuts owner decisions beyond noise, makes neither worse
 * beyond noise, and raises cost per task by at most `trial.max_cost_increase`. Everything else is drop:
 * a role that shows no measurable gain is not worth its tokens and coordination.
 */
export function trialVerdict(
  role: string,
  without: ArmRun[],
  withRole: ArmRun[],
  config: Pick<AblationConfig, "min_effect" | "trial">,
): TrialReport {
  if (!without.length || !withRole.length) throw new Error("a trial needs at least one run per arm");
  const col = (runs: ArmRun[], k: keyof ArmRun) => runs.map((r) => r[k]);
  const pass = compareBeyondNoise(col(without, "passRate"), col(withRole, "passRate"), config.min_effect);
  const asks = compareBeyondNoise(
    col(without, "interventionsPerTask"),
    col(withRole, "interventionsPerTask"),
    config.trial.min_intervention_effect,
  );
  const costWithout = stats(col(without, "costPerTaskUsd"));
  const costWith = stats(col(withRole, "costPerTaskUsd"));
  const costIncrease =
    costWithout.mean > 0
      ? (costWith.mean - costWithout.mean) / costWithout.mean
      : costWith.mean > 0
        ? Infinity
        : 0;

  const improves = pass > 0 || asks < 0;
  const hurts = pass < 0 || asks > 0;
  const tooCostly = costIncrease > config.trial.max_cost_increase;
  const reasons = [
    pass > 0
      ? "pass rate higher beyond noise"
      : pass < 0
        ? "pass rate lower beyond noise"
        : "pass rate: no change beyond noise",
    asks < 0
      ? "fewer owner decisions beyond noise"
      : asks > 0
        ? "more owner decisions beyond noise"
        : "owner decisions: no change beyond noise",
    `cost per task ${costIncrease >= 0 ? "+" : ""}${Number.isFinite(costIncrease) ? pct(costIncrease) : "∞"}` +
      ` (limit +${pct(config.trial.max_cost_increase)})${tooCostly ? ": too costly" : ""}`,
  ];
  return {
    role,
    verdict: improves && !hurts && !tooCostly ? "keep" : "drop",
    reasons,
    passRate: { without: stats(col(without, "passRate")), with: stats(col(withRole, "passRate")) },
    interventionsPerTask: {
      without: stats(col(without, "interventionsPerTask")),
      with: stats(col(withRole, "interventionsPerTask")),
    },
    costPerTaskUsd: { without: costWithout, with: costWith },
    costIncrease,
  };
}

/** The decision card for the owner (`agent_or_skill_change`), recommending the verdict. */
export function trialCard(report: TrialReport, runs: number): Card {
  const p = report.passRate;
  const context =
    `Eval trial, ${runs} run(s) per arm. Pass rate ${pct(p.without.mean)} without, ${pct(p.with.mean)} with. ` +
    `${report.reasons.join("; ")}.`;
  return {
    id: `trial-${report.role}`.slice(0, 40),
    event: "agent_or_skill_change",
    title: `Activate the ${report.role} role?`,
    context: context.slice(0, 400),
    options: [
      {
        label: `Activate ${report.role}`.slice(0, 40),
        detail: "Move it from trials to roles and its job types",
      },
      { label: "Keep in library (inactive)", detail: "Move it to factory/agent-library, never deleted" },
    ],
    recommended: report.verdict === "keep" ? 0 : 1,
  };
}
