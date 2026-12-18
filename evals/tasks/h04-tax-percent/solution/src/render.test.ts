import { describe, expect, it } from "vitest";
import { invoice } from "./fixtures.js";
import { renderText } from "./render.js";

describe("renderText", () => {
  it("renders lines and totals", () => {
    expect(renderText(invoice())).toBe(
      "Invoice 2026-001\nConsulting: 2 x 100.00 = 200.00\nNet: 200.00\nVAT 19%: 38.00\nTotal: 238.00",
    );
  });
});
