import { describe, expect, it } from "vitest";
import { invoice } from "./fixtures.js";
import { validateInvoice } from "./validate.js";

describe("validateInvoice", () => {
  it("accepts a valid invoice", () => {
    expect(() => validateInvoice(invoice())).not.toThrow();
  });
  it("rejects an invoice without lines", () => {
    expect(() => validateInvoice(invoice({ lines: [] }))).toThrow(/line/);
  });
});
