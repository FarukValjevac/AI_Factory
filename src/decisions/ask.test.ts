import { describe, expect, it } from "vitest";
import { askOwner, askOwnerBatch } from "./ask.js";
import { type Card, CardSchema, DESIGN_EVENT, fyiText, keyboard, linkRefs, renderCard } from "./card.js";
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
    downloadFile: async () => ({ path: "", bytes: Buffer.alloc(0) }),
    answerCallback: async () => undefined,
    clearButtons: async () => undefined,
    getUpdates: async (offset, timeout) => {
      if (offset === -1) return { updates: [], nextOffset: 1 };
      clock += (timeout ?? 25) * 1000;
      return { updates: batches.shift() ?? [], nextOffset: offset + 1 };
    },
  };
  /** Queues more update batches (for tests that read what was sent before answering). */
  const push = (...more: Update[][]) => batches.push(...more);
  return { tg, sent, push, now: () => new Date(clock) };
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

describe("links and examples", () => {
  it("turns PR and issue references into links, and leaves URL fragments alone", () => {
    expect(linkRefs("Fixed in #165, see AI_Factory#152 and other/repo#3.", "me/sharexp")).toBe(
      'Fixed in <a href="https://github.com/me/sharexp/issues/165">#165</a>, see ' +
        '<a href="https://github.com/me/AI_Factory/issues/152">AI_Factory#152</a> and ' +
        '<a href="https://github.com/other/repo/issues/3">other/repo#3</a>.',
    );
    expect(linkRefs("PR (#9) a<b", "me/x")).toBe(
      'PR (<a href="https://github.com/me/x/issues/9">#9</a>) a&lt;b',
    );
    expect(linkRefs("https://x.dev/page#12 and #4")).toBe("https://x.dev/page#12 and #4");
    expect(fyiText("run_finished", "M0 merged in #20", "me/x")).toContain(
      'href="https://github.com/me/x/issues/20"',
    );
  });

  const design = {
    id: "d1",
    event: DESIGN_EVENT,
    title: "Expense list layout",
    context: "How should a group's expenses look on a phone?",
    options: [{ label: "Cards" }, { label: "Compact table" }],
    recommended: 0,
  };

  it("refuses a design_choice card without an example for every option", () => {
    expect(CardSchema.safeParse(design).success).toBe(false);
    expect(CardSchema.safeParse({ ...design, examples: [{ option: 0, image: "shots/a.png" }] }).success).toBe(
      false,
    );
    expect(
      CardSchema.safeParse({
        ...design,
        examples: [
          { option: 0, image: "shots/a.png" },
          { option: 1, image: "shots/b.gif" },
        ],
      }).success,
    ).toBe(false);
    expect(
      CardSchema.safeParse({
        ...design,
        options: [{ label: "Only" }],
        examples: [{ option: 0, image: "a.png" }],
      }).success,
    ).toBe(false);
  });

  it("sends one captioned picture per option before the card", async () => {
    const c = CardSchema.parse({
      ...design,
      examples: [
        { option: 0, image: "shots/a.png", note: "Screenshot of #7" },
        { option: 1, image: "shots/b.png" },
      ],
    });
    const f = fakeTelegram([[tap("d1:1")]]);
    const read: string[] = [];
    const r = await askOwner(f.tg, c, {
      timeoutMinutes: 10,
      now: f.now,
      repo: "me/x",
      readImage: (p) => (read.push(p), new Uint8Array([1])),
    });
    expect(r).toMatchObject({ status: "answered", option: "Compact table" });
    expect(read).toEqual(["shots/a.png", "shots/b.png"]);
    expect(f.sent.map((s) => s.kind)).toEqual(["photo", "photo", "message"]);
    expect(f.sent[0]!.text).toContain("<b>A)</b> Cards");
    expect(f.sent[0]!.text).toContain('href="https://github.com/me/x/issues/7"');
    expect(f.sent[2]!.text).toContain("Compact table 🖼");
  });

  it("refuses to send examples without an image reader", async () => {
    const c = CardSchema.parse({
      ...design,
      examples: [
        { option: 0, image: "a.png" },
        { option: 1, image: "b.png" },
      ],
    });
    const f = fakeTelegram([]);
    await expect(askOwner(f.tg, c, { timeoutMinutes: 1, now: f.now })).rejects.toThrow(/image reader/);
    expect(f.sent).toEqual([]);
  });
});

describe("askOwnerBatch", () => {
  const second = CardSchema.parse({
    ...card,
    id: undefined,
    title: "Queue",
    options: [{ label: "SQS" }, { label: "None" }],
  });
  /** The batch's id, from the first button the batch sent. */
  const idOf = (f: ReturnType<typeof fakeTelegram>) =>
    (
      f.sent[0]?.markup as { inline_keyboard: { callback_data: string }[][] }
    ).inline_keyboard[0]![0]!.callback_data.split(".")[0];

  it("sends the open cards as one message and waits for every answer", async () => {
    const f = fakeTelegram([]);
    const answers = askOwnerBatch(f.tg, [card, second], { timeoutMinutes: 10, now: f.now });
    await Promise.resolve();
    const id = idOf(f);
    f.push([tap(`${id}.1:1`)], [tap("other:0")], [tap(`${id}.0:2`)]);
    const r = await answers;
    expect(f.sent.filter((s) => s.kind === "message")).toHaveLength(1);
    expect(f.sent[0]?.text).toMatch(/1\/2[\s\S]*Session storage[\s\S]*2\/2[\s\S]*Queue/);
    expect(r).toMatchObject([
      { status: "answered", option: "JWT only" },
      { status: "answered", option: "None" },
    ]);
  });

  it("takes a reply '<number>: <text>' to the batch message as that card's answer", async () => {
    const f = fakeTelegram([]);
    const answers = askOwnerBatch(f.tg, [card, second], { timeoutMinutes: 10, now: f.now });
    await Promise.resolve();
    const reply = (text: string, to: number): Update =>
      ({
        update_id: 2,
        message: {
          message_id: 7,
          from: { id: OWNER },
          chat: { id: OWNER },
          text,
          reply_to_message: { message_id: to },
        },
      }) as Update;
    f.push(
      [reply("2: Kafka, we run it already", 100), reply("1: ignored, not a reply to the batch", 55)],
      [tap(`${idOf(f)}.0:0`)],
    );
    expect(await answers).toMatchObject([
      { status: "answered", option: "Redis" },
      { status: "discuss", text: "Kafka, we run it already" },
    ]);
  });

  it("postpones the open cards on Later and pauses the rest on silence, never picking", async () => {
    const f = fakeTelegram([]);
    const later = askOwnerBatch(f.tg, [card, second], { timeoutMinutes: 10, now: f.now });
    await Promise.resolve();
    f.push([tap(`${idOf(f)}.0:0`), tap(`${idOf(f)}.later`)]);
    expect((await later).map((r) => r.status)).toEqual(["answered", "later"]);

    const g = fakeTelegram([]);
    expect(
      (await askOwnerBatch(g.tg, [card, second], { timeoutMinutes: 1, now: g.now })).map((r) => r.status),
    ).toEqual(["paused", "paused"]);
  });

  it("refuses cards that need their own message", async () => {
    const f = fakeTelegram([]);
    await expect(
      askOwnerBatch(f.tg, [{ ...card, diagram: "graph TD; A-->B" }], { timeoutMinutes: 1 }),
    ).rejects.toThrow(/sent alone/);
  });
});
