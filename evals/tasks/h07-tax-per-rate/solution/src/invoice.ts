import { type Cents, roundCents } from "./money.js";

export interface Line {
  description: string;
  quantity: number;
  unitPrice: Cents;
  taxRate?: number; // overrides the invoice's taxRate for this line, e.g. 0.07 or 0
}

export interface Invoice {
  id: string;
  orgId: string;
  number: string;
  date: string; // ISO 8601
  status: "draft" | "open" | "paid";
  lines: Line[];
  taxRate: number; // e.g. 0.19
  discountPercent?: number; // 0-100, applied before tax
}

export function lineTotal(line: Line): Cents {
  if (line.quantity < 0) throw new Error("quantity must not be negative");
  return line.quantity * line.unitPrice;
}

export function subtotal(invoice: Invoice): Cents {
  return invoice.lines.reduce((sum, l) => sum + lineTotal(l), 0);
}

export function discount(invoice: Invoice): Cents {
  const pct = invoice.discountPercent ?? 0;
  if (pct < 0 || pct > 100) throw new Error("discountPercent must be between 0 and 100");
  return roundCents((subtotal(invoice) * pct) / 100);
}

export interface TaxGroup {
  rate: number;
  net: Cents;
  tax: Cents;
}

/** Tax per rate, highest rate first: each rate's net after the invoice discount, taxed and rounded on its own. */
export function taxBreakdown(invoice: Invoice): TaxGroup[] {
  const pct = invoice.discountPercent ?? 0;
  discount(invoice); // validates the discount
  const gross = new Map<number, Cents>();
  for (const line of invoice.lines) {
    const rate = line.taxRate ?? invoice.taxRate;
    gross.set(rate, (gross.get(rate) ?? 0) + lineTotal(line));
  }
  return [...gross]
    .sort(([a], [b]) => b - a)
    .map(([rate, amount]) => {
      const net = amount - roundCents((amount * pct) / 100);
      return { rate, net, tax: roundCents(net * rate) };
    });
}

export function tax(invoice: Invoice): Cents {
  return taxBreakdown(invoice).reduce((sum, g) => sum + g.tax, 0);
}

export function total(invoice: Invoice): Cents {
  return subtotal(invoice) - discount(invoice) + tax(invoice);
}
