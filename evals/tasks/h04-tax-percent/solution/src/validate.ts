import type { Invoice } from "./invoice.js";

/** Throws on the first problem found. */
export function validateInvoice(invoice: Invoice): void {
  if (!invoice.number.trim()) throw new Error("number is required");
  if (invoice.lines.length === 0) throw new Error("an invoice needs at least one line");
  if (invoice.taxPercent < 0 || invoice.taxPercent > 100) throw new Error("taxPercent must be between 0 and 100");
  for (const line of invoice.lines)
    if (!Number.isInteger(line.unitPrice)) throw new Error("unitPrice must be whole cents");
}
