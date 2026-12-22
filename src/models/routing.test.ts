import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { CAPABILITIES, loadRegistry } from "./registry.js";
import { loadRouting, modelsFor, parseRouting, routingOverride } from "./routing.js";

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
