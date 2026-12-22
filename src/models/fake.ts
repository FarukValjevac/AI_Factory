// A deterministic provider for tests and scale simulations: answers instantly from rules and costs nothing.
// Select it with FACTORY_MODEL_PROVIDER=fake; FACTORY_FAKE_MODEL_RULES points to a YAML list of rules.
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import type { ModelProvider } from "./gateway.js";

const RuleSchema = z.object({
  /** A regular expression tested against the last user message. */
  match: z.string(),
  reply: z.string(),
  /** Only for this model id; any model when left out. */
  model: z.string().optional(),
});
export type FakeRule = z.infer<typeof RuleSchema>;

export function loadFakeRules(file: string): FakeRule[] {
  return z.array(RuleSchema).parse(parse(readFileSync(file, "utf8")) ?? []);
}

const tokens = (s: string) => Math.ceil(s.length / 4);

/** The first rule that matches wins; without one, a fixed answer that names the model and the prompt. */
export function fakeProvider(rules: FakeRule[] = []): ModelProvider {
  const compiled = rules.map((r) => ({ ...r, re: new RegExp(r.match) }));
  return {
    name: "fake",
    async chat(req) {
      const prompt = req.messages.findLast((m) => m.role === "user")?.content ?? "";
      const rule = compiled.find((r) => (!r.model || r.model === req.model) && r.re.test(prompt));
      const text = rule?.reply ?? `fake answer from ${req.model}: ${prompt.slice(0, 60)}`;
      const input = req.messages.reduce((n, m) => n + tokens(m.content), 0);
      return { text, model: req.model, input, output: tokens(text), cacheRead: 0, costUsd: 0 };
    },
  };
}
