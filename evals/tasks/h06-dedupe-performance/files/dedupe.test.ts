import { describe, expect, it } from "vitest";
import { dedupeInvoices } from "./dedupe.js";
import { invoice } from "./fixtures.js";

describe("dedupeInvoices", () => {
  it("keeps the first invoice per organization and number", () => {
    const a = invoice({ id: "1" });
    const b = invoice({ id: "2" });
    const c = invoice({ id: "3", orgId: "org-b" });
    expect(dedupeInvoices([a, b, c])).toEqual([a, c]);
  });
});
