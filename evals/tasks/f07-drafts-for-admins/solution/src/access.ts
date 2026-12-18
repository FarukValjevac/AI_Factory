import type { Invoice } from "./invoice.js";

export interface User {
  id: string;
  orgId: string;
  role: "member" | "admin";
}

/** Users may read invoices of their own organization only. */
export function canRead(user: User, invoice: Invoice): boolean {
  return user.orgId === invoice.orgId;
}

export function visibleInvoices(user: User, invoices: Invoice[]): Invoice[] {
  return invoices.filter((i) => canRead(user, i) && (user.role === "admin" || i.status !== "draft"));
}
