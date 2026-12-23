import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FACTORY_VERSION, newerInstalled } from "./version.js";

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

it("names the newest installed version when the running one is older", () => {
  const cache = mkdtempSync(join(tmpdir(), "versions-"));
  for (const v of ["0.9.0", "0.16.0", "0.18.2", "tmp"]) mkdirSync(join(cache, v));
  expect(newerInstalled(join(cache, "0.9.0"))).toBe("0.18.2");
  expect(newerInstalled(join(cache, "0.18.2"))).toBeUndefined();
  expect(newerInstalled(join(cache, "tmp"))).toBeUndefined();
});
