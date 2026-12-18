import { describe, expect, it } from "vitest";
import { askOwner } from "./ask.js";
import { type Card, CardSchema, keyboard, renderCard } from "./card.js";
import type { Telegram, Update } from "../telegram/client.js";

const OWNER = 42;
const card: Card = CardSchema.parse({
  id: "c1",
  event: "architecture_choice",
  title: "Session storage for login",
  context: "Login needs server-side sessions. Three options fit the stack.",
  options: [{ label: "Redis", detail: "fast, already used" }, { label: "Postgres" }, { label: "JWT only" }],
  recommended: 0,
});

/** Fake Telegram: replays scripted update batches and records what was sent. */
function fakeTelegram(batches: Update[][]) {
  const sent: { kind: string; text: string; markup?: unknown }[] = [];
  let clock = 0;
  const tg: Telegram = {
    sendMessage: async (text, markup) => (sent.push({ kind: "message", text, markup }), 100),
    sendPhoto: async (_png, caption, markup) => (sent.push({ kind: "photo", text: caption, markup }), 100),
    answerCallback: async () => undefined,
    clearButtons: async () => undefined,
    getUpdates: async (offset, timeout) => {
      if (offset === -1) return { updates: [], nextOffset: 1 };
      clock += (timeout ?? 25) * 1000;
      return { updates: batches.shift() ?? [], nextOffset: offset + 1 };
    },
  };
  return { tg, sent, now: () => new Date(clock) };
}

const tap = (data: string, from = OWNER): Update => ({
  update_id: 1,
  callback_query: { id: "q", from: { id: from }, data },
});

describe("askOwner", () => {
  it("returns the tapped option", async () => {
    const f = fakeTelegram([[tap("c1:1")]]);
    const r = await askOwner(f.tg, card, { timeoutMinutes: 10, now: f.now });
    expect(r).toMatchObject({ status: "answered", option: "Postgres", index: 1, by: OWNER });
  });

  it("ignores taps on other cards", async () => {
    const f = fakeTelegram([[tap("other:0")], [tap("c1:2")]]);
    const r = await askOwner(f.tg, card, { timeoutMinutes: 10, now: f.now });
    expect(r).toMatchObject({ status: "answered", option: "JWT only" });
  });

  it("collects a Discuss reply as text", async () => {
    const reply: Update = {
      update_id: 2,
      message: { message_id: 7, from: { id: OWNER }, chat: { id: OWNER }, text: "What about cost?" },
    };
    const f = fakeTelegram([[tap("c1:discuss")], [reply]]);
    expect(await askOwner(f.tg, card, { timeoutMinutes: 10, now: f.now })).toMatchObject({
      status: "discuss",
      text: "What about cost?",
    });
  });

  it("returns later when the owner postpones", async () => {
    const f = fakeTelegram([[tap("c1:later")]]);
    expect((await askOwner(f.tg, card, { timeoutMinutes: 10, now: f.now })).status).toBe("later");
  });

  it("pauses on timeout and never picks an option", async () => {
    const f = fakeTelegram([]);
    const r = await askOwner(f.tg, card, { timeoutMinutes: 1, now: f.now });
    expect(r.status).toBe("paused");
    expect(f.sent.at(-1)?.text).toMatch(/Paused/);
  });

  it("sends the diagram as a photo with the card as caption", async () => {
    const f = fakeTelegram([[tap("c1:0")]]);
    await askOwner(
      f.tg,
      { ...card, diagram: "graph TD; A-->B" },
      {
        timeoutMinutes: 10,
        now: f.now,
        renderDiagram: async () => new Uint8Array([1, 2, 3]),
      },
    );
    expect(f.sent[0]?.kind).toBe("photo");
  });

  it("falls back to the diagram source when rendering fails", async () => {
    const f = fakeTelegram([[tap("c1:0")]]);
    await askOwner(
      f.tg,
      { ...card, diagram: "graph TD; A-->B" },
      {
        timeoutMinutes: 10,
        now: f.now,
        renderDiagram: async () => undefined,
      },
    );
    expect(f.sent[0]?.text).toContain("<pre>graph TD; A--&gt;B</pre>");
  });
});

describe("card rendering", () => {
  it("fits a phone: options lettered, recommendation marked, timeout explained", () => {
    const text = renderCard(card, 240);
    expect(text).toContain("<b>A)</b> Redis ✅");
    expect(text).toContain("Recommended: <b>A</b>");
    expect(text).toContain("No answer in 4h → work pauses");
  });

  it("escapes HTML from card content", () => {
    expect(renderCard({ ...card, context: "<script>" }, 60)).toContain("&lt;script&gt;");
  });

  it("keeps callback data under Telegram's 64-byte limit", () => {
    for (const row of keyboard({ ...card, id: "x".repeat(40) }, "x".repeat(40))) {
      for (const b of row) expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64);
    }
  });

  it("rejects cards with more than four options or a bad recommendation", () => {
    const opts = Array.from({ length: 5 }, (_, i) => ({ label: `o${i}` }));
    expect(CardSchema.safeParse({ ...card, options: opts }).success).toBe(false);
    expect(CardSchema.safeParse({ ...card, recommended: 3 }).success).toBe(false);
  });
});
