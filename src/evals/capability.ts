// Evals for capabilities that are not agent work (summaries, translation, ...): each case is one prompt with a
// deterministic grader. Cases live in evals/capabilities/<capability>/<id>.yml; inputs are synthetic, never
// project data. A case may add a rubric for an LLM judge, which is injected and only used when given.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import type { ModelProvider } from "../models/gateway.js";
import { CAPABILITIES, type Capability } from "../models/registry.js";

/** A required fact: one string, or a list of alternatives of which one must appear (case-insensitive). */
const Fact = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);

export const CaseSchema = z
  .object({
    id: z.string().regex(/^[a-z][0-9]{2}-[a-z0-9-]+$/),
    capability: z.enum(CAPABILITIES),
    /** What the model is asked to do (the system message). */
    instruction: z.string().min(1),
    /** The material it works on (the user message). */
    input: z.string().min(1),
    max_tokens: z.number().int().positive().default(400),
    grade: z
      .object({
        must_contain: z.array(Fact).default([]),
        must_not_contain: z.array(z.string().min(1)).default([]),
        /** Exact substrings, case-sensitive: placeholders, markup, numbers. */
        verbatim: z.array(z.string().min(1)).default([]),
        max_words: z.number().int().positive().optional(),
        max_lines: z.number().int().positive().optional(),
        language: z.enum(["en", "de"]).optional(),
      })
      .strict(),
    /** For the optional LLM judge: what a passing answer must do beyond the checks above. */
    rubric: z.string().min(1).optional(),
    /** A good answer, written by hand: proves the checks can be met (a test grades it). */
    reference: z.string().min(1).optional(),
  })
  .strict();
export type CapabilityCase = z.infer<typeof CaseSchema>;

/** The cases of one capability, sorted by id. */
export function loadCases(evalsRoot: string, capability: Capability): CapabilityCase[] {
  const dir = join(evalsRoot, "capabilities", capability);
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yml"))
    .sort()
    .map((f) => {
      const parsed = CaseSchema.safeParse(parse(readFileSync(join(dir, f), "utf8")));
      if (!parsed.success)
        throw new Error(
          `${f}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
        );
      if (parsed.data.capability !== capability) throw new Error(`${f}: capability is not ${capability}`);
      if (`${parsed.data.id}.yml` !== f) throw new Error(`${f}: id must match the file name`);
      return parsed.data;
    });
}

const STOPWORDS = {
  en: ["the", "and", "is", "are", "to", "of", "with", "for", "you", "your", "this", "was", "not"],
  de: [
    "der",
    "die",
    "das",
    "und",
    "ist",
    "sind",
    "zu",
    "mit",
    "für",
    "sie",
    "ihr",
    "nicht",
    "ein",
    "eine",
    "wurde",
  ],
};

/** en or de, by which language's common words occur more often; undefined when neither occurs. */
export function detectLanguage(text: string): "en" | "de" | undefined {
  const words = text.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  const count = (l: "en" | "de") => words.filter((w) => STOPWORDS[l].includes(w)).length;
  const [en, de] = [count("en"), count("de")];
  return en === de ? undefined : en > de ? "en" : "de";
}

/** The reasons an answer fails the case's checks; empty when it passes. */
export function grade(c: CapabilityCase, answer: string): string[] {
  const g = c.grade;
  const lower = answer.toLowerCase();
  const fails: string[] = [];
  for (const fact of g.must_contain) {
    const alts = typeof fact === "string" ? [fact] : fact;
    if (!alts.some((a) => lower.includes(a.toLowerCase()))) fails.push(`missing: ${alts.join(" | ")}`);
  }
  for (const s of g.must_not_contain) if (lower.includes(s.toLowerCase())) fails.push(`contains: ${s}`);
  for (const s of g.verbatim) if (!answer.includes(s)) fails.push(`not kept verbatim: ${s}`);
  const words = answer.split(/\s+/).filter(Boolean).length;
  if (g.max_words && words > g.max_words) fails.push(`${words} words, at most ${g.max_words}`);
  const lines = answer.split("\n").filter((l) => l.trim()).length;
  if (g.max_lines && lines > g.max_lines) fails.push(`${lines} lines, at most ${g.max_lines}`);
  if (g.language) {
    const lang = detectLanguage(answer);
    if (lang !== g.language) fails.push(`language ${lang ?? "unknown"}, expected ${g.language}`);
  }
  return fails;
}

/** An LLM judge: true when the answer meets the rubric. Built from a provider with judgeWith. */
export type Judge = (c: CapabilityCase, answer: string) => Promise<boolean>;

export function judgeWith(provider: ModelProvider, model: string): Judge {
  return async (c, answer) => {
    const r = await provider.chat({
      model,
      maxTokens: 5,
      temperature: 0,
      tags: { capability: c.capability, task: `eval-judge:${c.id}` },
      messages: [
        { role: "system", content: "You grade an answer against a rubric. Reply with exactly PASS or FAIL." },
        {
          role: "user",
          content: `Task: ${c.instruction}\n\nInput:\n${c.input}\n\nRubric: ${c.rubric}\n\nAnswer:\n${answer}`,
        },
      ],
    });
    return /^\s*PASS\b/i.test(r.text);
  };
}

export interface CaseResult {
  id: string;
  model: string;
  pass: boolean;
  fails: string[];
  costUsd: number;
  ms: number;
  answer: string;
}

/**
 * Runs every case on every model, one call at a time. A failed call counts as a failed case. Stops before the
 * next call once the spend reaches maxUsd; the cases not run are left out of the results.
 */
export async function runCases(
  cases: CapabilityCase[],
  models: string[],
  provider: ModelProvider,
  opts: { judge?: Judge; maxUsd?: number; now?: () => number } = {},
): Promise<{ results: CaseResult[]; stopped: boolean }> {
  const now = opts.now ?? Date.now;
  const results: CaseResult[] = [];
  let spent = 0;
  for (const model of models)
    for (const c of cases) {
      if (opts.maxUsd !== undefined && spent >= opts.maxUsd) return { results, stopped: true };
      const start = now();
      try {
        const r = await provider.chat({
          model,
          maxTokens: c.max_tokens,
          temperature: 0,
          tags: { capability: c.capability, task: `eval:${c.id}` },
          messages: [
            { role: "system", content: c.instruction },
            { role: "user", content: c.input },
          ],
        });
        spent += r.costUsd;
        const ms = now() - start;
        const fails = grade(c, r.text);
        if (!fails.length && c.rubric && opts.judge && !(await opts.judge(c, r.text)))
          fails.push("judge: rubric not met");
        results.push({ id: c.id, model, pass: !fails.length, fails, costUsd: r.costUsd, ms, answer: r.text });
      } catch (e) {
        const fails = [`call failed: ${(e as Error).message}`];
        results.push({ id: c.id, model, pass: false, fails, costUsd: 0, ms: now() - start, answer: "" });
      }
    }
  return { results, stopped: false };
}
