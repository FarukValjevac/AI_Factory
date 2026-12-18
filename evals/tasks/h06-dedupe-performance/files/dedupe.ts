import type { Invoice } from "./invoice.js";

/**
 * Removes repeated invoices from an import: keeps the first invoice for each
 * (orgId, number) pair and drops later ones, in input order. Does not change the input.
 */
export function dedupeInvoices(invoices: Invoice[]): Invoice[] {
  const kept: Invoice[] = [];
  for (const invoice of invoices) {
    const seen = kept.some((k) => k.orgId === invoice.orgId && k.number === invoice.number);
    if (!seen) kept.push(invoice);
  }
  return kept;
}
