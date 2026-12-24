import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { alertOwner } from "./alert.js";
import { telegram, telegramConfigFromEnv } from "./client.js";
import { askOwner } from "../decisions/ask.js";
import { SwitchedOffError, switchedOff, switchTelegram, untilSwitchedOff } from "./switch.js";

const bot = { FACTORY_TELEGRAM_BOT_TOKEN: "t", FACTORY_TELEGRAM_OWNER_ID: "42" };
const settings = () => join(mkdtempSync(join(tmpdir(), "switch-")), "config", "settings");

describe("the off switch", () => {
  it.each(["off", "OFF", " off ", "false", "0", "no"])("%j counts as no Telegram", (value) => {
    expect(telegramConfigFromEnv({ ...bot, FACTORY_TELEGRAM: value })).toBeUndefined();
    expect(telegramConfigFromEnv({ ...bot, FACTORY_TELEGRAM: value }, "send")).toBeUndefined();
  });

  it.each(["", "on"])("%j leaves it on", (value) => {
    expect(telegramConfigFromEnv({ ...bot, FACTORY_TELEGRAM: value })?.ownerId).toBe(42);
  });

  it("sends no alert from a cloud session", () => {
    const send = vi.fn();
    const card = { title: "t", context: "c", options: [], recommended: 0 };
    const env = { ...bot, CLAUDE_CODE_REMOTE: "true", FACTORY_TELEGRAM: "off" };
    expect(alertOwner("app", [card], undefined, env, send)).toEqual({});
    expect(send).not.toHaveBeenCalled();
  });

  it("changes only its own line, and back again", () => {
    const file = settings();
    switchTelegram(true, file);
    expect(switchedOff(file)).toBe(true);
    const others = "# mine\nFACTORY_TELEGRAM_BOT_TOKEN=t\nFACTORY_TELEGRAM_OWNER_ID=42\n";
    writeFileSync(file, `export FACTORY_TELEGRAM=on\n${others}`);
    switchTelegram(true, file);
    switchTelegram(true, file);
    expect(readFileSync(file, "utf8")).toBe(`${others}FACTORY_TELEGRAM=off\n`);
    switchTelegram(false, file);
    expect(readFileSync(file, "utf8")).toBe(others);
    expect(switchedOff(file)).toBe(false);
  });

  it("is on without a settings file", () => {
    expect(switchedOff(settings())).toBe(false);
  });

  it("ends a card that waits when the switch is used, without another message", async () => {
    let off = false;
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      const method = url.split("/").at(-1)!;
      calls.push(method);
      if (calls.length === 3) off = true; // during the poll after the card was sent
      const result = method === "getUpdates" ? [] : { message_id: 1 };
      return new Response(JSON.stringify({ ok: true, result }));
    }) as unknown as typeof fetch;
    const tg = untilSwitchedOff(telegram({ token: "t", ownerId: 42, fetchImpl }), () => off);
    const card = {
      event: "e",
      title: "t",
      context: "c",
      options: [{ label: "A" }, { label: "B" }],
      recommended: 0,
    };
    await expect(askOwner(tg, card, { timeoutMinutes: 5 })).rejects.toThrow(SwitchedOffError);
    expect(calls).toEqual(["getUpdates", "sendMessage", "getUpdates"]);
  });
});
