import { discount, lineTotal, subtotal, tax, total, type Invoice } from "./invoice.js";
import { formatCents } from "./money.js";

/** Plain-text invoice for e-mails. */
export function renderText(invoice: Invoice): string {
  const lines = invoice.lines.map(
    (l) => `${l.description}: ${l.quantity} x ${formatCents(l.unitPrice)} = ${formatCents(lineTotal(l))}`,
  );
  return [
    `Invoice ${invoice.number}`,
    ...lines,
    `Net: ${formatCents(subtotal(invoice) - discount(invoice))}`,
    `VAT ${Math.round(invoice.taxRate * 1000) / 10}%: ${formatCents(tax(invoice))}`,
    `Total: ${formatCents(total(invoice))}`,
  ].join("\n");
}
