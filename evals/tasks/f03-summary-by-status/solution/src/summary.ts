import { total, type Invoice } from "./invoice.js";
import type { Cents } from "./money.js";

export function summaryByStatus(invoices: Invoice[]): Record<Invoice["status"], Cents> {
  const out: Record<Invoice["status"], Cents> = { draft: 0, open: 0, paid: 0 };
  for (const i of invoices) out[i.status] += total(i);
  return out;
}
