import { describe, expect, it } from "vitest";
import { findChrome, renderMermaid } from "./diagram.js";

describe("findChrome", () => {
  it("prefers the configured path", () => {
    expect(findChrome({ FACTORY_CHROME_PATH: "/x/chrome" }, () => false)).toBe("/x/chrome");
  });

  it("falls back to known install locations", () => {
    expect(findChrome({}, (p) => p === "/usr/bin/chromium")).toBe("/usr/bin/chromium");
  });

  it("returns undefined when no browser exists", () => {
    expect(findChrome({}, () => false)).toBeUndefined();
  });
});

describe("renderMermaid", () => {
  it("returns undefined instead of throwing when rendering fails", async () => {
    const png = await renderMermaid("graph TD; A-->B", async () => {
      throw new Error("no browser");
    });
    expect(png).toBeUndefined();
  });
});
