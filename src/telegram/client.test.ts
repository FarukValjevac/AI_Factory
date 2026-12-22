import { describe, expect, it } from "vitest";
import { telegram, telegramConfigFromEnv } from "./client.js";

function fakeFetch(result: unknown, ok = true) {
  const calls: { url: string; body: unknown }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: init.body });
    return new Response(JSON.stringify({ ok, result, description: ok ? undefined : "Unauthorized" }));
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("telegram client", () => {
  it("drops updates that are not from the owner", async () => {
    const { f } = fakeFetch([
      { update_id: 5, callback_query: { id: "a", from: { id: 42 }, data: "x" } },
      { update_id: 6, callback_query: { id: "b", from: { id: 666 }, data: "x" } },
    ]);
    const tg = telegram({ token: "T", ownerId: 42, fetchImpl: f });
    const { updates, nextOffset } = await tg.getUpdates(0, 0);
    expect(updates.map((u) => u.update_id)).toEqual([5]);
    expect(nextOffset).toBe(7);
  });

  it("drops voice messages from anyone but the owner", async () => {
    const voice = (id: number, from: number) => ({
      update_id: id,
      message: { message_id: id, from: { id: from }, chat: { id: from }, voice: { file_id: `F${id}` } },
    });
    const { f } = fakeFetch([voice(1, 42), voice(2, 666)]);
    const { updates } = await telegram({ token: "T", ownerId: 42, fetchImpl: f }).getUpdates(0, 0);
    expect(updates.map((u) => u.message?.voice?.file_id)).toEqual(["F1"]);
  });

  it("sends messages only to the owner, with HTML parse mode", async () => {
    const { f, calls } = fakeFetch({ message_id: 9 });
    const id = await telegram({ token: "T", ownerId: 42, fetchImpl: f }).sendMessage("hi");
    expect(id).toBe(9);
    expect(JSON.parse(String(calls[0]?.body))).toMatchObject({ chat_id: 42, text: "hi", parse_mode: "HTML" });
  });

  it("never puts the token in error messages", async () => {
    const { f } = fakeFetch(null, false);
    const err = await telegram({ token: "SECRET-TOKEN", ownerId: 42, fetchImpl: f })
      .sendMessage("x")
      .catch((e: Error) => e);
    expect(String(err)).toContain("Unauthorized");
    expect(String(err)).not.toContain("SECRET-TOKEN");
  });
});

describe("telegramConfigFromEnv", () => {
  it("needs both token and a numeric owner id", () => {
    expect(telegramConfigFromEnv({})).toBeUndefined();
    expect(
      telegramConfigFromEnv({ FACTORY_TELEGRAM_BOT_TOKEN: "t", FACTORY_TELEGRAM_OWNER_ID: "abc" }),
    ).toBeUndefined();
    expect(
      telegramConfigFromEnv({ FACTORY_TELEGRAM_BOT_TOKEN: "t", FACTORY_TELEGRAM_OWNER_ID: "42" }),
    ).toEqual({
      token: "t",
      ownerId: 42,
    });
  });
});
