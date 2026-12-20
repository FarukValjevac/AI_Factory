// Acceptance criteria of a job's issue: the Lead reports which ones the work meets (criteria.json in the job
// notes), and the runner ticks those in the issue and notes the unmet ones, so a closed issue shows what was
// checked (#208). The texts written to the project never mention the factory (lesson 42).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export interface Criterion {
  /** Position among the issue's checkboxes, from 1. */
  n: number;
  text: string;
  checked: boolean;
}

const BOX = /^(\s*[-*]\s+\[)([ xX])(\]\s+)(.*)$/;

/** Every checkbox line of an issue body, in order. */
export function parseCriteria(body: string): Criterion[] {
  return body
    .split("\n")
    .map((l) => BOX.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m, i) => ({ n: i + 1, text: (m[4] ?? "").trim(), checked: m[2] !== " " }));
}

/** The body with the given checkboxes (by position, from 1) ticked; everything else unchanged. */
export function tickBody(body: string, ns: number[]): string {
  const want = new Set(ns);
  let n = 0;
  return body
    .split("\n")
    .map((l) => {
      const m = BOX.exec(l);
      if (!m) return l;
      n++;
      return want.has(n) ? `${m[1]}x${m[3]}${m[4]}` : l;
    })
    .join("\n");
}

export const CriteriaReportSchema = z.array(
  z.object({
    n: z.number().int().min(1),
    met: z.boolean(),
    /** The test, command or file that shows it is met, or why it is not. */
    evidence: z.string().min(3),
  }),
);
export type CriteriaReport = z.infer<typeof CriteriaReportSchema>;

export const criteriaFile = (jobNotes: string) => join(jobNotes, "criteria.json");

/** The Lead's report, undefined when it is missing, "invalid" when it cannot be read. */
export function readCriteriaReport(jobNotes: string): CriteriaReport | undefined | "invalid" {
  const f = criteriaFile(jobNotes);
  if (!existsSync(f)) return undefined;
  try {
    return CriteriaReportSchema.parse(JSON.parse(readFileSync(f, "utf8")));
  } catch {
    return "invalid";
  }
}

export interface CriteriaOutcome {
  /** Checkboxes to tick: met and not ticked yet. */
  tick: number[];
  unmet: { n: number; text: string; note: string }[];
  /** Open checkboxes the report says nothing about. */
  unreported: Criterion[];
  /** One line per problem, for the job summary; empty when everything is met. */
  summary: string[];
}

export function criteriaOutcome(
  body: string,
  report: CriteriaReport | undefined | "invalid",
): CriteriaOutcome {
  const all = parseCriteria(body);
  const open = all.filter((c) => !c.checked);
  if (report === undefined || report === "invalid") {
    const why = report === "invalid" ? "criteria.json could not be read" : "no criteria.json";
    return {
      tick: [],
      unmet: [],
      unreported: open,
      summary: open.length
        ? [`Acceptance criteria not reported (${why}): ${open.length} left unticked.`]
        : [],
    };
  }
  const byN = new Map(report.map((r) => [r.n, r]));
  const tick = open.filter((c) => byN.get(c.n)?.met).map((c) => c.n);
  const unmet = open
    .filter((c) => byN.get(c.n)?.met === false)
    .map((c) => ({ n: c.n, text: c.text, note: (byN.get(c.n) as { evidence: string }).evidence }));
  const unreported = open.filter((c) => !byN.has(c.n));
  const summary = [
    ...unmet.map((u) => `Not met: ${u.n}. ${u.text} (${u.note})`),
    ...(unreported.length ? [`Not reported: ${unreported.map((c) => `${c.n}. ${c.text}`).join("; ")}`] : []),
  ];
  return { tick, unmet, unreported, summary };
}

/** A plain comment for the issue about what is not met yet, written as any developer would. */
export function unmetComment(unmet: CriteriaOutcome["unmet"]): string | undefined {
  if (!unmet.length) return undefined;
  return ["Not met yet:", ...unmet.map((u) => `- ${u.text}: ${u.note}`)].join("\n");
}

/** Added to the job prompt when the issue has open checkboxes. */
export const criteriaRule = (jobNotes: string) =>
  `Before you finish, write ${criteriaFile(jobNotes)}: a JSON array with one entry per checkbox of the issue above, numbered from 1 in order, {"n": 1, "met": true, "evidence": "<the test, command or file that shows it>"}; for an unmet one, "met": false and why. Mark met only what the work really meets.`;
