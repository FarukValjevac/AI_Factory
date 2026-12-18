import type { Invoice } from "./invoice.js";

/** Throws on the first problem found. */
export function validateInvoice(invoice: Invoice): void {
  if (!invoice.number.trim()) throw new Error("number is required");
  if (invoice.lines.length === 0) throw new Error("an invoice needs at least one line");
  if (invoice.taxRate < 0 || invoice.taxRate > 1) throw new Error("taxRate must be between 0 and 1");
  for (const line of invoice.lines)
    if (!Number.isInteger(line.unitPrice)) throw new Error("unitPrice must be whole cents");
}
