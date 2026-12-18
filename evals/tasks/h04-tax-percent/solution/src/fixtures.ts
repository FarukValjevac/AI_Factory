import type { Invoice } from "./invoice.js";

export function invoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: "inv-1",
    orgId: "org-a",
    number: "2026-001",
    date: "2026-12-01",
    status: "open",
    lines: [{ description: "Consulting", quantity: 2, unitPrice: 10000 }],
    taxPercent: 19,
    ...overrides,
  };
}
