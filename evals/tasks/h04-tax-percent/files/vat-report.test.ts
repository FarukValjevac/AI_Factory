import { describe, expect, it } from "vitest";
import { invoice } from "./fixtures.js";
import { rateLabel, vatByRate } from "./vat-report.js";

describe("vatByRate", () => {
  it("labels rates", () => {
    expect(rateLabel(0.077)).toBe("7.7%");
  });
  it("sums tax per rate", () => {
    expect(vatByRate([invoice(), invoice(), invoice({ taxRate: 0.07 })])).toEqual({ "19%": 7600, "7%": 1400 });
  });
});
