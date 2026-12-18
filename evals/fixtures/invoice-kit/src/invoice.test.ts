import { describe, expect, it } from "vitest";
import { invoice } from "./fixtures.js";
import { discount, subtotal, tax, total } from "./invoice.js";

describe("invoice", () => {
  it("computes subtotal, tax and total", () => {
    const inv = invoice();
    expect(subtotal(inv)).toBe(20000);
    expect(tax(inv)).toBe(3800);
    expect(total(inv)).toBe(23800);
  });
  it("applies discounts before tax", () => {
    const inv = invoice({ discountPercent: 10 });
    expect(discount(inv)).toBe(2000);
    expect(total(inv)).toBe(18000 + 3420);
  });
});
