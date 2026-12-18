import { tax, type Invoice } from "./invoice.js";
import type { Cents } from "./money.js";

/** Label for a tax rate in percent: 19 → "19%", 7.7 → "7.7%". */
export function rateLabel(percent: number): string {
  return `${Math.round(percent * 10) / 10}%`;
}

/** Tax collected per rate label across sent invoices (drafts are left out). */
export function vatByRate(invoices: Invoice[]): Record<string, Cents> {
  const out: Record<string, Cents> = {};
  for (const invoice of invoices) {
    if (invoice.status === "draft") continue;
    const label = rateLabel(invoice.taxPercent);
    out[label] = (out[label] ?? 0) + tax(invoice);
  }
  return out;
}
