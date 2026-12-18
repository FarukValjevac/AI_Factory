import { discount, lineTotal, subtotal, tax, total, type Invoice } from "./invoice.js";
import { formatCents } from "./money.js";
import { rateLabel } from "./vat-report.js";

/** Plain-text invoice for e-mails. */
export function renderText(invoice: Invoice): string {
  const lines = invoice.lines.map(
    (l) => `${l.description}: ${l.quantity} x ${formatCents(l.unitPrice)} = ${formatCents(lineTotal(l))}`,
  );
  return [
    `Invoice ${invoice.number}`,
    ...lines,
    `Net: ${formatCents(subtotal(invoice) - discount(invoice))}`,
    `VAT ${rateLabel(invoice.taxPercent)}: ${formatCents(tax(invoice))}`,
    `Total: ${formatCents(total(invoice))}`,
  ].join("\n");
}
