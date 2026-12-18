import { total, type Invoice } from "./invoice.js";
import type { Cents } from "./money.js";

/** Invoices the customer owes as of a day: sent (not drafts), not paid, dated on or before the day. */
function owed(invoices: Invoice[], asOf: string): Invoice[] {
  return invoices.filter((i) => i.status === "open" && i.date <= asOf);
}

export function outstanding(invoices: Invoice[], asOf: string): Cents {
  return owed(invoices, asOf).reduce((sum, i) => sum + total(i), 0);
}

export function outstandingByOrg(invoices: Invoice[], asOf: string): Record<string, Cents> {
  const out: Record<string, Cents> = {};
  for (const i of owed(invoices, asOf)) out[i.orgId] = (out[i.orgId] ?? 0) + total(i);
  for (const [org, amount] of Object.entries(out)) if (amount === 0) delete out[org];
  return out;
}
