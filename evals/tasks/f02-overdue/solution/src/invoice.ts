import { type Cents, roundCents } from "./money.js";

export interface Line {
  description: string;
  quantity: number;
  unitPrice: Cents;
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

export function tax(invoice: Invoice): Cents {
  return roundCents((subtotal(invoice) - discount(invoice)) * invoice.taxRate);
}

export function total(invoice: Invoice): Cents {
  return subtotal(invoice) - discount(invoice) + tax(invoice);
}

export function isOverdue(invoice: Invoice, today: string, days = 30): boolean {
  if (invoice.status !== "open") return false;
  const due = new Date(`${invoice.date}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + days);
  return today > due.toISOString().slice(0, 10);
}
