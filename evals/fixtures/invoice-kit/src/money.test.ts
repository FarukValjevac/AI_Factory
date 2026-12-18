import { describe, expect, it } from "vitest";
import { formatCents, roundCents, toCents } from "./money.js";

describe("money", () => {
  it("parses amounts", () => {
    expect(toCents("12.5")).toBe(1250);
    expect(toCents("-3.07")).toBe(-307);
  });
  it("formats cents", () => {
    expect(formatCents(123450)).toBe("1234.50");
    expect(formatCents(-5)).toBe("-0.05");
  });
  it("rounds half away from zero", () => {
    expect(roundCents(2.5)).toBe(3);
    expect(roundCents(-2.5)).toBe(-3);
  });
});
