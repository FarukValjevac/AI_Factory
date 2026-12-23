import { z } from "zod";

/** Design questions are answered by looking: every option needs an example image. */
export const DESIGN_EVENT = "design_choice";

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
    /** Why only the owner can answer, or false. Required on technical cards the policy hands to the factory. */
    owner_needed: z.union([z.literal(false), z.string().min(1).max(200)]).optional(),
    diagram: z.string().optional(),
    links: z
      .array(z.object({ label: z.string(), url: z.url() }))
      .max(3)
      .optional(),
    /** One picture per option (a screenshot or mockup in the repo), sent before the card. */
    examples: z
      .array(
        z.object({
          option: z.number().int().min(0),
          image: z.string().regex(/\.(png|jpe?g|webp)$/i, "examples must be .png, .jpg or .webp files"),
          note: z.string().max(200).optional(),
        }),
      )
      .max(4)
      .optional(),
  })
  .refine((c) => c.recommended === undefined || c.recommended < c.options.length, {
    message: "recommended must point to an option",
  })
  .refine((c) => (c.examples ?? []).every((e) => e.option < c.options.length), {
    message: "every example must point to an option",
  })
  .refine(
    (c) =>
      c.event !== DESIGN_EVENT ||
      (c.options.length >= 2 && c.options.every((_, i) => (c.examples ?? []).some((e) => e.option === i))),
    {
      message:
        'a design_choice card needs at least two options and an example image for every option: add examples: [{ option: 0, image: "<path in the repo>.png", note?: "..." }, ...], e.g. a Playwright screenshot of each variant',
    },
  );
export type Card = z.infer<typeof CardSchema>;

export const ResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("answered"),
    option: z.string(),
    index: z.number().int().min(0),
    /** The owner's Telegram user id, or the factory for a technical question. */
    by: z.union([z.number(), z.literal("factory")]),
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

/**
 * Escapes text for Telegram HTML and turns GitHub references into links: `#12` (this repo), `Repo#12`
 * (same owner) and `owner/repo#12`. Without a repo, plain `#12` stays text. URL fragments are left alone.
 */
export function linkRefs(text: string, repo?: string): string {
  const owner = repo?.split("/")[0];
  return escapeHtml(text).replace(
    /(^|[\s([,;:])(?:([\w.-]+)\/)?([\w.-]+)?#(\d+)\b/g,
    (whole, pre: string, o: string | undefined, name: string | undefined, n: string) => {
      const target = name ? `${o ?? owner ?? ""}/${name}` : repo;
      if (!target || target.startsWith("/")) return whole;
      const label = whole.slice(pre.length);
      return `${pre}<a href="https://github.com/${target}/issues/${n}">${label}</a>`;
    },
  );
}

/** Phone-sized HTML for Telegram: title, context, lettered options, recommendation, timeout rule. */
export function renderCard(card: Card, timeoutMinutes: number, repo?: string): string {
  const t = (s: string) => linkRefs(s, repo);
  const lines = [
    `🟡 <b>DECISION</b> · ${escapeHtml(card.event)}`,
    `<b>${t(card.title)}</b>`,
    "",
    t(card.context),
    "",
    ...card.options.map(
      (o, i) =>
        `<b>${LETTERS[i]})</b> ${t(o.label)}${i === card.recommended ? " ✅" : ""}` +
        (o.detail ? `\n    ${t(o.detail)}` : "") +
        ((card.examples ?? []).some((e) => e.option === i) ? " 🖼" : ""),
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

export function fyiText(event: string, text: string, repo?: string): string {
  return `ℹ️ <b>FYI</b> · ${escapeHtml(event)}\n${linkRefs(text, repo)}`;
}

/** Caption for an option's example picture: the option's letter and label, then the note. */
export function exampleCaption(card: Card, ex: { option: number; note?: string }, repo?: string): string {
  const o = card.options[ex.option]!;
  return `<b>${LETTERS[ex.option]})</b> ${linkRefs(o.label, repo)}${ex.note ? `\n${linkRefs(ex.note, repo)}` : ""}`;
}
