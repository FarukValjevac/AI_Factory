import { tax, type Invoice } from "./invoice.js";
import type { Cents } from "./money.js";

/** Label for a tax rate: 0.19 → "19%", 0.077 → "7.7%". */
export function rateLabel(rate: number): string {
  return `${Math.round(rate * 1000) / 10}%`;
}

/** Tax collected per rate label across sent invoices (drafts are left out). */
export function vatByRate(invoices: Invoice[]): Record<string, Cents> {
  const out: Record<string, Cents> = {};
  for (const invoice of invoices) {
    if (invoice.status === "draft") continue;
    const label = rateLabel(invoice.taxRate);
    out[label] = (out[label] ?? 0) + tax(invoice);
  }
  return out;
}
