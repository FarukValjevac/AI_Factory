import { describe, expect, it } from "vitest";
import { FACTORY_VERSION } from "./version.js";

describe("FACTORY_VERSION", () => {
  it("is a semantic version", () => {
    expect(FACTORY_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
