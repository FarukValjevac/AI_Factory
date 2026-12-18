import { z } from "zod";

export const CardSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/)
      .optional(),
    event: z.string().min(1),
    title: z.string().min(1).max(120),
    context: z.string().min(1).max(400),
    options: z
      .array(z.object({ label: z.string().min(1).max(40), detail: z.string().max(160).optional() }))
      .min(1)
      .max(4),
    recommended: z.number().int().min(0).optional(),
    diagram: z.string().optional(),
    links: z
      .array(z.object({ label: z.string(), url: z.url() }))
      .max(3)
      .optional(),
  })
  .refine((c) => c.recommended === undefined || c.recommended < c.options.length, {
    message: "recommended must point to an option",
  });
export type Card = z.infer<typeof CardSchema>;

export const ResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("answered"),
    option: z.string(),
    index: z.number().int().min(0),
    by: z.number(),
    at: z.string(),
  }),
  z.object({ status: z.literal("discuss"), text: z.string(), by: z.number(), at: z.string() }),
  z.object({ status: z.literal("later"), by: z.number(), at: z.string() }),
  z.object({ status: z.literal("paused"), reason: z.literal("timeout"), at: z.string() }),
]);
export type DecisionResult = z.infer<typeof ResultSchema>;

const LETTERS = ["A", "B", "C", "D"];

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Phone-sized HTML for Telegram: title, context, lettered options, recommendation, timeout rule. */
export function renderCard(card: Card, timeoutMinutes: number): string {
  const lines = [
    `🟡 <b>DECISION</b> · ${escapeHtml(card.event)}`,
    `<b>${escapeHtml(card.title)}</b>`,
    "",
    escapeHtml(card.context),
    "",
    ...card.options.map(
      (o, i) =>
        `<b>${LETTERS[i]})</b> ${escapeHtml(o.label)}${i === card.recommended ? " ✅" : ""}` +
        (o.detail ? `\n    ${escapeHtml(o.detail)}` : ""),
    ),
  ];
  if (card.recommended !== undefined) lines.push("", `Recommended: <b>${LETTERS[card.recommended]}</b>`);
  for (const l of card.links ?? [])
    lines.push(`🔗 <a href="${escapeHtml(l.url)}">${escapeHtml(l.label)}</a>`);
  const hours = timeoutMinutes >= 60 ? `${Math.round(timeoutMinutes / 60)}h` : `${timeoutMinutes}m`;
  lines.push("", `<i>No answer in ${hours} → work pauses (never auto-picked).</i>`);
  return lines.join("\n");
}

export interface Button {
  text: string;
  callback_data: string;
}

/** Inline keyboard: one row of options, one row with Discuss and Later. callback_data stays < 64 bytes. */
export function keyboard(card: Card, cardId: string): Button[][] {
  return [
    card.options.map((o, i) => ({
      text: `${LETTERS[i]}${i === card.recommended ? " ✅" : ""}`,
      callback_data: `${cardId}:${i}`,
    })),
    [
      { text: "💬 Discuss", callback_data: `${cardId}:discuss` },
      { text: "⏸ Later", callback_data: `${cardId}:later` },
    ],
  ];
}

export function fyiText(event: string, text: string): string {
  return `ℹ️ <b>FYI</b> · ${escapeHtml(event)}\n${escapeHtml(text)}`;
}
