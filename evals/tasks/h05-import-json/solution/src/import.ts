import type { Invoice, Line } from "./invoice.js";

const STATUSES: readonly Invoice["status"][] = ["draft", "open", "paid"];

type Obj = Record<string, unknown>;

function fail(message: string): never {
  throw new Error(`invalid invoice: ${message}`);
}

function isObject(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(o: Obj, key: string): string {
  const v = o[key];
  if (typeof v !== "string" || v.trim() === "") fail(`${key} must be a non-empty string`);
  return v;
}

function num(o: Obj, key: string, ok: (n: number) => boolean): number {
  const v = o[key];
  if (typeof v !== "number" || !Number.isFinite(v) || !ok(v)) fail(`${key} is out of range`);
  return v;
}

function isoDate(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

function parseLine(v: unknown): Line {
  if (!isObject(v)) fail("line must be an object");
  return {
    description: str(v, "description"),
    quantity: num(v, "quantity", (n) => n >= 0),
    unitPrice: num(v, "unitPrice", Number.isSafeInteger),
  };
}

/** Parses untrusted JSON into a valid Invoice; throws an Error otherwise. Builds a fresh object (no prototype tricks). */
export function parseInvoice(json: string): Invoice {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    fail("not JSON");
  }
  if (!isObject(data)) fail("must be an object");
  const status = data["status"];
  if (typeof status !== "string" || !STATUSES.includes(status as Invoice["status"])) fail("unknown status");
  const date = str(data, "date");
  if (!isoDate(date)) fail("date must be a calendar date YYYY-MM-DD");
  const lines = data["lines"];
  if (!Array.isArray(lines)) fail("lines must be an array");
  const invoice: Invoice = {
    id: str(data, "id"),
    orgId: str(data, "orgId"),
    number: str(data, "number"),
    date,
    status: status as Invoice["status"],
    lines: lines.map(parseLine),
    taxRate: num(data, "taxRate", (n) => n >= 0 && n <= 1),
  };
  if (data["discountPercent"] !== undefined)
    invoice.discountPercent = num(data, "discountPercent", (n) => n >= 0 && n <= 100);
  return invoice;
}
