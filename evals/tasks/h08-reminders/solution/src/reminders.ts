import type { Invoice } from "./invoice.js";

export type ReminderResult = { id: string; ok: true } | { id: string; ok: false; error: string };

export interface ReminderOptions {
  /** Sends running at the same time; default 4. */
  concurrency?: number;
}

/** Sends a reminder for every open invoice, keeping up to `concurrency` sends running; results in input order. */
export async function sendReminders(
  invoices: Invoice[],
  send: (invoice: Invoice) => Promise<void>,
  options: ReminderOptions = {},
): Promise<ReminderResult[]> {
  const concurrency = options.concurrency ?? 4;
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error("concurrency must be a positive integer");
  const due = invoices.filter((i) => i.status === "open");
  const results: ReminderResult[] = new Array(due.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < due.length) {
      const index = next++;
      const invoice = due[index] as Invoice;
      try {
        await send(invoice);
        results[index] = { id: invoice.id, ok: true };
      } catch (e) {
        results[index] = { id: invoice.id, ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, due.length) }, worker));
  return results;
}
