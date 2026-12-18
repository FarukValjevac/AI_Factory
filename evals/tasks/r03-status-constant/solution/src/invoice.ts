import { type Cents, roundCents } from "./money.js";

export interface Line {
  description: string;
  quantity: number;
  unitPrice: Cents;
}

export const STATUSES = ["draft", "open", "paid"] as const;
export type Status = (typeof STATUSES)[number];

export interface Invoice {
  id: string;
  orgId: string;
  number: string;
  date: string; // ISO 8601
  status: Status;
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

export function tax(invoice: Invoice): Cents {
  return roundCents((subtotal(invoice) - discount(invoice)) * invoice.taxRate);
}

export function total(invoice: Invoice): Cents {
  return subtotal(invoice) - discount(invoice) + tax(invoice);
}
