import type { Invoice } from "./invoice.js";

const COUPONS: Record<string, number> = { WELCOME10: 10, VIP25: 25 };

export function applyCoupon(invoice: Invoice, code: string): Invoice {
  const pct = COUPONS[code.toUpperCase()];
  if (pct === undefined) throw new Error(`unknown coupon: ${code}`);
  return { ...invoice, discountPercent: pct };
}
