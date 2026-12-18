import type { Invoice } from "./invoice.js";

/**
 * Removes repeated invoices from an import: keeps the first invoice for each
 * (orgId, number) pair and drops later ones, in input order. Does not change the input.
 * Linear time: one Set of numbers per organization (no joined string keys, which could collide).
 */
export function dedupeInvoices(invoices: Invoice[]): Invoice[] {
  const seen = new Map<string, Set<string>>();
  const kept: Invoice[] = [];
  for (const invoice of invoices) {
    let numbers = seen.get(invoice.orgId);
    if (!numbers) seen.set(invoice.orgId, (numbers = new Set()));
    if (numbers.has(invoice.number)) continue;
    numbers.add(invoice.number);
    kept.push(invoice);
  }
  return kept;
}
