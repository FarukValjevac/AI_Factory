import { describe, expect, it } from "vitest";
import { FACTORY_VERSION } from "./version.js";

describe("FACTORY_VERSION", () => {
  it("is a semantic version", () => {
    expect(FACTORY_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe("plugin version", () => {
  it("is the same in package.json, plugin.json and marketplace.json", async () => {
    const { readFileSync } = await import("node:fs");
    const plugin = JSON.parse(readFileSync(".claude-plugin/plugin.json", "utf8")) as { version: string };
    const market = JSON.parse(readFileSync(".claude-plugin/marketplace.json", "utf8")) as {
      metadata: { version: string };
    };
    expect(plugin.version).toBe(FACTORY_VERSION);
    expect(market.metadata.version).toBe(FACTORY_VERSION);
  });
});
