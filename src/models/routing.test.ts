import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { CAPABILITIES, loadRegistry } from "./registry.js";
import { freeOnly, loadRouting, modelCap, modelsFor, parseRouting, routingOverride } from "./routing.js";

const root = process.cwd();
const models = loadRegistry(root);
const OPUS = "anthropic/claude-opus-5.6";
const HAIKU = "anthropic/claude-haiku-5.5";
const MISTRAL = "mistralai/mistral-5-flash";

const homeWith = (routing: unknown) => {
  const home = mkdtempSync(join(tmpdir(), "routing-"));
  writeFileSync(routingOverride(home), stringify(routing));
  return home;
};

describe("factory/routing.yml", () => {
  it("is valid and routes every capability", () => {
    const r = loadRouting(root);
    for (const cap of CAPABILITIES) expect(modelsFor(r, cap).length, cap).toBeGreaterThan(0);
  });
});

describe("parseRouting", () => {
  it.each([
    ["an unknown model", { capabilities: { coding: ["vendor/nope"] } }, /unknown model vendor\/nope/],
    [
      "an unknown capability",
      { capabilities: { dancing: [OPUS] } },
      /capabilities: Unrecognized key: "dancing"/,
    ],
    ["a model without the capability", { capabilities: { speech: [OPUS] } }, /does not have speech/],
    ["an unknown model in a task", { tasks: { t: ["vendor/nope"] } }, /tasks\.t: unknown model/],
    ["an empty list", { capabilities: { coding: [] } }, /capabilities\.coding/],
    [
      "an unknown model in budgets",
      { budgets: { models: { "vendor/nope": 1 } } },
      /budgets\.models: unknown/,
    ],
    ["a negative budget", { budgets: { model_daily_usd: -1 } }, /budgets\.model_daily_usd/],
    ["an alias to an unknown model", { aliases: { x: "vendor/nope" } }, /aliases\.x: unknown model/],
    ["an unknown model in a tier", { tiers: { cheap: ["vendor/nope"] } }, /tiers\.cheap: unknown model/],
    ["a tier inside a tier", { tiers: { a: [OPUS], b: ["a"] } }, /tiers\.b: unknown model a/],
    ["a name used for an alias and a tier", { aliases: { a: OPUS }, tiers: { a: [OPUS] } }, /a: both/],
    ["an alias name with a slash", { aliases: { "v/x": OPUS } }, /aliases/],
    [
      "a tier with no model for the capability",
      { tiers: { t: [OPUS] }, capabilities: { speech: ["t"] } },
      /tier t has no model with speech/,
    ],
    [
      "an alias without the capability",
      { aliases: { o: OPUS }, capabilities: { speech: ["o"] } },
      /o does not have speech/,
    ],
    ["an unknown field", { fallback: [] }, /fallback/],
  ])("rejects %s", (_why, routing, error) => {
    expect(() => parseRouting(stringify(routing), models)).toThrow(error);
  });
});

describe("loadRouting", () => {
  it("without an override file is the factory policy", () => {
    expect(loadRouting(root, mkdtempSync(join(tmpdir(), "routing-")))).toEqual(loadRouting(root));
  });

  it("applies precedence: project task, factory task, project capability, factory capability", () => {
    const base = loadRouting(root);
    const r = loadRouting(
      root,
      homeWith({ capabilities: { docs: [MISTRAL] }, tasks: { "release-notes": [HAIKU] } }),
    );
    expect(modelsFor(r, "docs", "release-notes")).toEqual([HAIKU]); // project task
    expect(modelsFor(r, "docs", "commit-message")).toEqual(base.tasks["commit-message"]); // factory task
    expect(modelsFor(r, "docs", "no-such-task")).toEqual([MISTRAL]); // project capability
    expect(modelsFor(r, "coding")).toEqual(base.capabilities.coding); // factory capability

    const t = loadRouting(root, homeWith({ tasks: { "commit-message": [MISTRAL] } }));
    expect(modelsFor(t, "docs", "commit-message")).toEqual([MISTRAL]); // project task beats factory task
  });

  it("rejects an override with an unknown model, naming the file", () => {
    const home = homeWith({ capabilities: { coding: ["vendor/nope"] } });
    expect(() => loadRouting(root, home)).toThrow(new RegExp(`${routingOverride(home)}.*unknown model`));
  });
});

describe("free-only and budgets", () => {
  it("lays the project's switch and caps over the factory's", () => {
    const base = loadRouting(root);
    const r = loadRouting(root, homeWith({ free_only: true, budgets: { models: { [OPUS]: 50 } } }));
    expect(r.free_only).toBe(true);
    expect(modelCap(r, OPUS)).toBe(50);
    expect(modelCap(r, HAIKU)).toBe(base.budgets?.model_daily_usd);
    expect(r.budgets?.product_daily_usd).toBe(base.budgets?.product_daily_usd);
    expect(loadRouting(root, homeWith({ budgets: { model_daily_usd: 1 } })).free_only).toBe(base.free_only);
  });

  it("FACTORY_FREE_ONLY beats routing.yml", () => {
    const r = { aliases: {}, tiers: {}, capabilities: {}, tasks: {}, free_only: true };
    expect(freeOnly(r, {})).toEqual({ on: true, from: "routing.yml" });
    expect(freeOnly(r, { FACTORY_FREE_ONLY: "0" })).toEqual({ on: false, from: "FACTORY_FREE_ONLY" });
    expect(freeOnly({ ...r, free_only: undefined }, { FACTORY_FREE_ONLY: "true" })).toEqual({
      on: true,
      from: "FACTORY_FREE_ONLY",
    });
    expect(freeOnly({ ...r, free_only: undefined }, {}).on).toBe(false);
  });
});

describe("tiers and aliases", () => {
  const SONNET = "anthropic/claude-sonnet-5.6";
  const GPT = "openai/gpt-6.2-sol";
  const policy = {
    aliases: { opus: OPUS, sonnet: SONNET, haiku: HAIKU },
    tiers: { strong: ["opus", GPT], cheap: ["haiku", MISTRAL] },
    capabilities: { coding: ["sonnet", "strong"], docs: ["cheap"] },
    tasks: { notes: [MISTRAL, "cheap"] },
  };

  it("resolve to concrete models; a list can end in a tier, without duplicates", () => {
    const r = parseRouting(stringify(policy), models);
    expect(modelsFor(r, "coding")).toEqual([SONNET, OPUS, GPT]);
    expect(modelsFor(r, "docs", "notes")).toEqual([MISTRAL, HAIKU]);
  });

  it("keep only a tier's models that have the capability", () => {
    const r = parseRouting(stringify({ ...policy, capabilities: { tests: ["strong", "cheap"] } }), models);
    expect(modelsFor(r, "tests")).toEqual([OPUS, GPT, HAIKU]); // mistral-5-flash has no tests
  });

  it("an unknown name in a list fails", () => {
    const bad = { ...policy, capabilities: { planning: ["haiku-less", "strong"] } };
    expect(() => parseRouting(stringify(bad), models)).toThrow(
      /capabilities\.planning: unknown model haiku-less/,
    );
  });

  it("an override can use the factory's aliases and tiers", () => {
    const r = loadRouting(root, homeWith({ capabilities: { coding: ["sonnet", "free"] } }));
    expect(modelsFor(r, "coding")).toEqual([
      SONNET,
      "z-ai/glm-5.3:free",
      "nvidia/nemotron-3-ultra-550b-a55b:free",
    ]);
  });
});
