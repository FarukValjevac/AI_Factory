import { randomBytes } from "node:crypto";
import {
  type Card,
  type DecisionResult,
  escapeHtml,
  exampleCaption,
  fyiText,
  keyboard,
  renderCard,
} from "./card.js";
import type { CommandRunner } from "./diagram.js";
import { renderMermaid } from "./diagram.js";
import type { Telegram } from "../telegram/client.js";

export interface AskOptions {
  timeoutMinutes: number;
  now?: () => Date;
  renderDiagram?: (src: string) => Promise<Uint8Array | undefined>;
  runner?: CommandRunner;
  /** owner/name: turns #12 references into links. */
  repo?: string;
  /** Reads an example image (path from the card). Required when the card has examples. */
  readImage?: (path: string) => Uint8Array;
}

/** Sends a decision card and waits for the owner's answer. Silence returns `paused`, never an option. */
export async function askOwner(tg: Telegram, card: Card, opts: AskOptions): Promise<DecisionResult> {
  const now = opts.now ?? (() => new Date());
  const cardId = card.id ?? randomBytes(4).toString("hex");
  const text = renderCard(card, opts.timeoutMinutes, opts.repo);
  const markup = { inline_keyboard: keyboard(card, cardId) };

  // Skip anything that arrived before this card.
  let { nextOffset: offset } = await tg.getUpdates(-1, 0);

  // Examples first, so the pictures are on screen above the card's buttons.
  for (const ex of card.examples ?? []) {
    if (!opts.readImage) throw new Error("this card has examples but no image reader was given");
    await tg.sendPhoto(opts.readImage(ex.image), exampleCaption(card, ex, opts.repo));
  }

  let messageId: number;
  const png = card.diagram
    ? await (opts.renderDiagram ?? ((s) => renderMermaid(s, opts.runner)))(card.diagram)
    : undefined;
  if (png && text.length <= 1024) {
    messageId = await tg.sendPhoto(png, text, markup);
  } else {
    if (png) await tg.sendPhoto(png, `<b>${escapeHtml(card.title)}</b>`);
    const diagramText = card.diagram && !png ? `\n\n<pre>${escapeHtml(card.diagram)}</pre>` : "";
    messageId = await tg.sendMessage(text + diagramText, markup);
  }

  const deadline = now().getTime() + opts.timeoutMinutes * 60_000;
  let discussing = false;
  while (now().getTime() < deadline) {
    const wait = Math.max(1, Math.min(25, Math.ceil((deadline - now().getTime()) / 1000)));
    const { updates, nextOffset } = await tg.getUpdates(offset, wait);
    offset = nextOffset;
    for (const u of updates) {
      const at = now().toISOString();
      const cb = u.callback_query;
      if (cb?.data?.startsWith(`${cardId}:`)) {
        const choice = cb.data.slice(cardId.length + 1);
        if (choice === "discuss") {
          discussing = true;
          await tg.answerCallback(cb.id, "Reply to the card with your thoughts");
          continue;
        }
        await tg.clearButtons(messageId);
        if (choice === "later") {
          await tg.answerCallback(cb.id, "Paused");
          return { status: "later", by: cb.from.id, at };
        }
        const index = Number(choice);
        const option = card.options[index];
        if (option) {
          await tg.answerCallback(cb.id, `Chosen: ${option.label}`);
          return { status: "answered", option: option.label, index, by: cb.from.id, at };
        }
      }
      const msg = u.message;
      if (msg?.text && (msg.reply_to_message?.message_id === messageId || discussing)) {
        await tg.clearButtons(messageId);
        return { status: "discuss", text: msg.text, by: msg.from?.id ?? 0, at };
      }
    }
  }
  await tg.clearButtons(messageId).catch(() => undefined);
  await tg.sendMessage(`⏸ Paused: no answer for <b>${escapeHtml(card.title)}</b>.`);
  return { status: "paused", reason: "timeout", at: now().toISOString() };
}

export async function notifyOwner(tg: Telegram, event: string, text: string, repo?: string): Promise<void> {
  await tg.sendMessage(fyiText(event, text, repo));
}

/** Telegram's limit for one message. */
const MESSAGE_MAX = 4096;

/**
 * Sends several open cards as one message (a row of buttons per card) and waits until each is answered, by a tap or
 * by a reply "<number>: <text>" to the message. "Later" postpones every card still open; silence pauses them. Cards with pictures or diagrams need their own message.
 */
export async function askOwnerBatch(
  tg: Telegram,
  cards: Card[],
  opts: Pick<AskOptions, "timeoutMinutes" | "now" | "repo">,
): Promise<DecisionResult[]> {
  if (cards.some((c) => c.examples?.length || c.diagram))
    throw new Error("cards with examples or a diagram are sent alone");
  const now = opts.now ?? (() => new Date());
  const batchId = randomBytes(4).toString("hex");
  const text =
    cards
      .map((c, n) => `<b>${n + 1}/${cards.length}</b> ${renderCard(c, opts.timeoutMinutes, opts.repo)}`)
      .join("\n\n") +
    "\n\n<i>In your own words: reply to this message with the number and your answer, e.g. 1: …</i>";
  if (text.length > MESSAGE_MAX) throw new Error(`${cards.length} cards do not fit one message: send fewer`);
  const rows = cards.map((c, n) =>
    keyboard(c, `${batchId}.${n}`)[0]!.map((b) => ({ ...b, text: `${n + 1}${b.text}` })),
  );
  let { nextOffset: offset } = await tg.getUpdates(-1, 0);
  const messageId = await tg.sendMessage(text, {
    inline_keyboard: [...rows, [{ text: "⏸ Later", callback_data: `${batchId}.later` }]],
  });

  const results: (DecisionResult | undefined)[] = cards.map(() => undefined);
  const open = () => results.some((r) => !r);
  const deadline = now().getTime() + opts.timeoutMinutes * 60_000;
  while (open() && now().getTime() < deadline) {
    const wait = Math.max(1, Math.min(25, Math.ceil((deadline - now().getTime()) / 1000)));
    const { updates, nextOffset } = await tg.getUpdates(offset, wait);
    offset = nextOffset;
    for (const u of updates) {
      const msg = u.message;
      const reply =
        msg?.reply_to_message?.message_id === messageId &&
        /^\s*(\d+)\s*[:.)]\s*([\s\S]+)/.exec(msg.text ?? "");
      if (reply) {
        const i = Number(reply[1]) - 1;
        if (i >= 0 && i < cards.length && !results[i])
          results[i] = {
            status: "discuss",
            text: reply[2]!.trim(),
            by: msg!.from?.id ?? 0,
            at: now().toISOString(),
          };
        continue;
      }
      const cb = u.callback_query;
      if (!cb?.data?.startsWith(`${batchId}.`)) continue;
      const at = now().toISOString();
      const [n, choice] = cb.data.slice(batchId.length + 1).split(":");
      if (n === "later") {
        results.forEach((r, i) => (results[i] = r ?? { status: "later", by: cb.from.id, at }));
        await tg.answerCallback(cb.id, "Paused");
        continue;
      }
      const i = Number(n);
      const option = cards[i]?.options[Number(choice)];
      if (!option || results[i]) continue;
      results[i] = { status: "answered", option: option.label, index: Number(choice), by: cb.from.id, at };
      await tg.answerCallback(cb.id, `${i + 1}: ${option.label}`);
    }
  }
  await tg.clearButtons(messageId).catch(() => undefined);
  if (open()) await tg.sendMessage(`⏸ Paused: no answer for ${results.filter((r) => !r).length} card(s).`);
  return results.map((r) => r ?? { status: "paused", reason: "timeout", at: now().toISOString() });
}
