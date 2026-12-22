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

/** A 1x1 PNG, the fake's generated image. */
export const FAKE_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

/**
 * The first rule that matches wins; without one, a fixed answer that names the model and the prompt. Rules see
 * each attachment as a marker after the prompt (`[image_url image/png]`, `[input_audio ogg]`); asked for images,
 * the fake returns FAKE_PNG.
 */
export function fakeProvider(rules: FakeRule[] = []): ModelProvider {
  const compiled = rules.map((r) => ({ ...r, re: new RegExp(r.match) }));
  return {
    name: "fake",
    async chat(req) {
      const marks = (req.attachments ?? []).map((a) =>
        a.type === "image_url"
          ? `[image_url ${/^data:([^;,]+)/.exec(a.image_url.url)?.[1] ?? "url"}]`
          : `[input_audio ${a.input_audio.format}]`,
      );
      const prompt = [req.messages.findLast((m) => m.role === "user")?.content ?? "", ...marks].join(" ");
      const rule = compiled.find((r) => (!r.model || r.model === req.model) && r.re.test(prompt));
      const text = rule?.reply ?? `fake answer from ${req.model}: ${prompt.slice(0, 60)}`;
      const input = req.messages.reduce((n, m) => n + tokens(m.content), 0);
      const images = req.modalities?.includes("image") ? { images: [FAKE_PNG] } : {};
      return { text, model: req.model, input, output: tokens(text), cacheRead: 0, costUsd: 0, ...images };
    },
  };
}
