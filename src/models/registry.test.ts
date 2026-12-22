import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { CAPABILITIES, loadRegistry, modelLine, parseRegistry, withCapability } from "./registry.js";

const entry = {
  id: "vendor/model-a",
  provider: "openrouter",
  capabilities: ["coding", "review"],
  paid: true,
  price: { input: 3, output: 15 },
  context: 200000,
  privacy: "no_training",
  source: "https://openrouter.ai/vendor/model-a",
  data_terms: "https://example.com/privacy",
};
const registry = (...models: unknown[]) => stringify({ models });

describe("factory/models.yml", () => {
  it("is valid", () => {
    expect(() => loadRegistry(process.cwd())).not.toThrow();
  });

  it("has a model for every capability except image generation, which is off", () => {
    const models = loadRegistry(process.cwd());
    const missing = CAPABILITIES.filter((cap) => !withCapability(models, cap).length);
    expect(missing).toEqual(["image_generation"]);
  });
});

describe("docs/capabilities.md", () => {
  it("documents every capability with an example and a quality note", () => {
    const sections = readFileSync("docs/capabilities.md", "utf8").split(/^## /m).slice(1);
    expect(sections.map((s) => s.split("\n")[0])).toEqual([...CAPABILITIES]);
    for (const s of sections) expect(s).toMatch(/\*\*Example:\*\*[\s\S]*\*\*Good output:\*\*/);
  });
});

describe("parseRegistry", () => {
  it("accepts a complete entry and defaults evals to none", () => {
    const [m] = parseRegistry(registry(entry));
    expect(m?.evals).toEqual({});
    expect(modelLine(m!)).toBe("vendor/model-a · $3/$15 per M in/out · 200k · no_training · coding, review");
  });

  it("shows the latest eval score per capability", () => {
    const [m] = parseRegistry(
      registry({ ...entry, evals: { review: { score: 0.7, date: "2026-01-02", run: "r1" } } }),
    );
    expect(modelLine(m!)).toMatch(/ · evals: review 0\.70 \(2026-01-02\)$/);
    expect(() => parseRegistry(registry({ ...entry, evals: { review: 0.7 } }))).toThrow(/evals/);
  });

  it.each([
    ["an unknown capability", { capabilities: ["dancing"] }, /capabilities/],
    ["no capability", { capabilities: [] }, /capabilities/],
    ["an unknown privacy class", { privacy: "public" }, /privacy/],
    ["a negative price", { price: { input: -1, output: 1 } }, /price/],
    ["paid without a price", { price: { input: 0, output: 0 } }, /paid must be true/],
    ["free with a price", { paid: false }, /paid must be true/],
    ["a missing source", { source: undefined }, /source/],
    ["data terms that are not a link", { data_terms: "ask them" }, /data_terms/],
    ["an eval score above 1", { evals: { coding: 1.5 } }, /evals/],
    ["an unknown field", { speed: "fast" }, /speed/],
  ])("rejects %s", (_why, change, error) => {
    expect(() => parseRegistry(registry({ ...entry, ...change }))).toThrow(error);
  });

  it("filters by capability", () => {
    const models = parseRegistry(registry(entry, { ...entry, id: "vendor/b", capabilities: ["docs"] }));
    expect(withCapability(models, "coding").map((m) => m.id)).toEqual(["vendor/model-a"]);
    expect(withCapability(models)).toHaveLength(2);
  });

  it("rejects a model listed twice", () => {
    expect(() => parseRegistry(registry(entry, entry))).toThrow(/listed twice/);
  });
});
