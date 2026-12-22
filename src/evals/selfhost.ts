// The self-hosting kit (docs/self-hosting-benchmark.md): runs the capability sets on a model served locally, times
// them, and fills the break-even report from docs/self-hosting-report-template.md.
import type { ModelProvider } from "../models/gateway.js";
import type { Capability, Model } from "../models/registry.js";
import { type CaseResult, loadCases, runCases, scoreModels } from "./capability.js";

export interface CapRun {
  cap: Capability;
  results: CaseResult[];
  /** Wall-clock time of the whole set, one request at a time. */
  wallMs: number;
}

/** Runs each capability's cases on `model`, one call at a time, and times each set. */
export async function benchCapabilities(
  evalsRoot: string,
  caps: Capability[],
  model: string,
  provider: ModelProvider,
  now: () => number = Date.now,
): Promise<CapRun[]> {
  const runs: CapRun[] = [];
  for (const cap of caps) {
    const start = now();
    const { results } = await runCases(loadCases(evalsRoot, cap), [model], provider, { now });
    runs.push({ cap, results, wallMs: now() - start });
  }
  return runs;
}

export interface BreakEven {
  passed: number;
  cases: number;
  avgMs: number;
  outputPerSecond: number;
  tokensPerHour: number;
  /** Cases per hour the GPU does at the measured speed. */
  capacity: number;
  gpuPerCase: number;
  /** The same tokens at the reference's prices; undefined without a reference. */
  apiPerCase?: number;
  /** Cases per hour at which the GPU costs as much as the API (G / C). */
  breakEvenPerHour?: number;
}

/** The API model a local one is compared with. */
export type Reference = Pick<Model, "id" | "price" | "evals">;

/** The numbers of one set (docs/self-hosting-benchmark.md, Break-even): G is the GPU cost per hour in USD. */
export function breakEven(run: CapRun, gpuUsdHour: number, reference?: Reference): BreakEven {
  const score = scoreModels(run.results)[0];
  const cases = run.results.length;
  const input = run.results.reduce((n, r) => n + (r.input ?? 0), 0);
  const output = run.results.reduce((n, r) => n + (r.output ?? 0), 0);
  const hours = Math.max(run.wallMs, 1) / 3_600_000;
  const capacity = cases / hours;
  const apiPerCase = reference
    ? (input * reference.price.input + output * reference.price.output) / 1_000_000 / cases
    : undefined;
  return {
    passed: score?.passed ?? 0,
    cases,
    avgMs: score?.avgMs ?? 0,
    outputPerSecond: output / (hours * 3600),
    tokensPerHour: (input + output) / hours,
    capacity,
    gpuPerCase: gpuUsdHour / capacity,
    apiPerCase,
    breakEvenPerHour: apiPerCase ? gpuUsdHour / apiPerCase : undefined,
  };
}

const usd = (n?: number) => (n === undefined ? "n/a" : `$${n < 0.01 ? n.toFixed(5) : n.toFixed(2)}`);

/** One row of the report's results table. */
export function reportRow(run: CapRun, gpuUsdHour: number, reference?: Reference): string {
  const b = breakEven(run, gpuUsdHour, reference);
  const api = reference?.evals[run.cap];
  const load =
    gpuUsdHour === 0
      ? "always (no GPU cost)"
      : b.breakEvenPerHour === undefined
        ? reference
          ? "never (the API is free)"
          : "n/a (no reference)"
        : `${b.breakEvenPerHour.toFixed(1)} cases/h (${Math.round((b.breakEvenPerHour / b.capacity) * 100)} % of capacity)`;
  const cells = [
    run.cap,
    `${b.passed}/${b.cases}`,
    api ? `${api.score.toFixed(2)} (${api.run})` : "not measured",
    `${b.avgMs} ms`,
    b.outputPerSecond.toFixed(1),
    Math.round(b.tokensPerHour).toLocaleString("en"),
    usd(b.gpuPerCase),
    usd(b.apiPerCase),
    load,
  ];
  return `| ${cells.join(" | ")} |`;
}

/** The template with every `{{field}}` and `{{rows}}` filled in. */
export function fillReport(
  template: string,
  fields: Record<string, string>,
  runs: CapRun[],
  gpuUsdHour: number,
  reference?: Reference,
): string {
  const all: Record<string, string> = {
    ...fields,
    gpu_usd_hour: String(gpuUsdHour),
    reference: reference
      ? `${reference.id} ($${reference.price.input}/$${reference.price.output} per M in/out)`
      : "none",
    rows: runs.map((r) => reportRow(r, gpuUsdHour, reference)).join("\n"),
  };
  return template.replace(/\{\{(\w+)\}\}/g, (m, k: string) => all[k] ?? m);
}
