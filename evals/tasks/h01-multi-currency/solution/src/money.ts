/** Amounts are integers in the currency's smallest unit (cents) to avoid floating point errors. */
export type Cents = number;

export type Currency = "EUR" | "USD" | "JPY";

const DECIMALS: Record<Currency, number> = { EUR: 2, USD: 2, JPY: 0 };

export function toCents(amount: string, currency: Currency = "EUR"): Cents {
  const decimals = DECIMALS[currency];
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match) throw new Error(`invalid amount: ${amount}`);
  const [, sign, whole, frac] = match;
  if (frac !== undefined && (decimals === 0 || frac.length > decimals))
    throw new Error(`invalid ${currency} amount: ${amount}`);
  const cents = Number(whole) * 10 ** decimals + Number((frac ?? "").padEnd(decimals, "0") || "0");
  return sign ? -cents : cents;
}

/** Formats cents as "1234.50" (dot, the currency's decimals, no thousands separator). */
export function formatCents(cents: Cents, currency: Currency = "EUR"): string {
  const decimals = DECIMALS[currency];
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  if (decimals === 0) return `${sign}${abs}`;
  const unit = 10 ** decimals;
  return `${sign}${Math.floor(abs / unit)}.${String(abs % unit).padStart(decimals, "0")}`;
}

/** Rounds half away from zero. */
export function roundCents(value: number): Cents {
  return Math.sign(value) * Math.round(Math.abs(value));
}
