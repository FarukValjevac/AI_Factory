import { total, type Invoice } from "./invoice.js";
import { formatCents } from "./money.js";

const HEADER = "date,number,amount,status";

function cell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** CSV with header `date,number,amount,status`; amount is the invoice total. */
export function toCsv(invoices: Invoice[]): string {
  const rows = invoices.map((i) => [i.date, i.number, formatCents(total(i)), i.status].map(cell).join(","));
  return [HEADER, ...rows].join("\n") + "\n";
}
