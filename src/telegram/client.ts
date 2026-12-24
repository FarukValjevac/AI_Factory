import { z } from "zod";
import { telegramOff } from "./switch.js";

/** Minimal Telegram Bot API client over fetch. Only allowlisted users' updates are ever returned. */
export interface TelegramConfig {
  token: string;
  ownerId: number;
  apiBase?: string;
  fetchImpl?: typeof fetch;
}

const UserSchema = z.object({ id: z.number() });
const MessageSchema = z.object({
  message_id: z.number(),
  from: UserSchema.optional(),
  chat: z.object({ id: z.number() }),
  text: z.string().optional(),
  voice: z.object({ file_id: z.string(), duration: z.number().optional() }).optional(),
  reply_to_message: z.object({ message_id: z.number() }).optional(),
});
const UpdateSchema = z.object({
  update_id: z.number(),
  message: MessageSchema.optional(),
  callback_query: z
    .object({
      id: z.string(),
      from: UserSchema,
      data: z.string().optional(),
      message: MessageSchema.optional(),
    })
    .optional(),
});
export type Update = z.infer<typeof UpdateSchema>;

export class TelegramError extends Error {}

export function telegram(cfg: TelegramConfig) {
  const base = `${cfg.apiBase ?? "https://api.telegram.org"}/bot${cfg.token}`;
  const doFetch = cfg.fetchImpl ?? fetch;

  async function call<T>(
    method: string,
    body: Record<string, unknown> | FormData,
    timeoutMs = 30_000,
  ): Promise<T> {
    const isForm = body instanceof FormData;
    const res = await doFetch(`${base}/${method}`, {
      method: "POST",
      headers: isForm ? undefined : { "content-type": "application/json" },
      body: isForm ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json = (await res.json()) as { ok: boolean; result?: T; description?: string };
    // Never include the URL in errors: it contains the token.
    if (!json.ok) throw new TelegramError(`Telegram ${method} failed: ${json.description ?? res.status}`);
    return json.result as T;
  }

  return {
    async sendMessage(text: string, replyMarkup?: unknown): Promise<number> {
      const r = await call<{ message_id: number }>("sendMessage", {
        chat_id: cfg.ownerId,
        text,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
      return r.message_id;
    },

    async sendPhoto(png: Uint8Array, caption: string, replyMarkup?: unknown): Promise<number> {
      const form = new FormData();
      form.set("chat_id", String(cfg.ownerId));
      form.set("caption", caption.slice(0, 1024));
      form.set("parse_mode", "HTML");
      if (replyMarkup) form.set("reply_markup", JSON.stringify(replyMarkup));
      form.set("photo", new Blob([new Uint8Array(png)], { type: "image/png" }), "diagram.png");
      return (await call<{ message_id: number }>("sendPhoto", form)).message_id;
    },

    /** Downloads a file the owner sent (getFile, then the file URL); returns its path on Telegram and its bytes. */
    async downloadFile(fileId: string): Promise<{ path: string; bytes: Buffer }> {
      const { file_path } = await call<{ file_path?: string }>("getFile", { file_id: fileId });
      if (!file_path) throw new TelegramError("Telegram getFile returned no file_path");
      const res = await doFetch(
        `${cfg.apiBase ?? "https://api.telegram.org"}/file/bot${cfg.token}/${file_path}`,
        {
          signal: AbortSignal.timeout(60_000),
        },
      );
      // Never include the URL in errors: it contains the token.
      if (!res.ok) throw new TelegramError(`Telegram file download failed: ${res.status}`);
      return { path: file_path, bytes: Buffer.from(await res.arrayBuffer()) };
    },

    async answerCallback(id: string, text: string): Promise<void> {
      await call("answerCallbackQuery", { callback_query_id: id, text });
    },

    async clearButtons(messageId: number): Promise<void> {
      await call("editMessageReplyMarkup", {
        chat_id: cfg.ownerId,
        message_id: messageId,
        reply_markup: { inline_keyboard: [] },
      });
    },

    /** Long-polls for updates; drops anything not from the owner. */
    async getUpdates(offset: number, timeoutSec = 25): Promise<{ updates: Update[]; nextOffset: number }> {
      const raw = await call<unknown[]>(
        "getUpdates",
        { offset, timeout: timeoutSec, allowed_updates: ["message", "callback_query"] },
        (timeoutSec + 10) * 1000,
      );
      const all = z.array(UpdateSchema).parse(raw);
      const nextOffset = all.length ? Math.max(...all.map((u) => u.update_id)) + 1 : offset;
      const fromOwner = (u: Update) => (u.callback_query?.from.id ?? u.message?.from?.id) === cfg.ownerId;
      return { updates: all.filter(fromOwner), nextOffset };
    },
  };
}
export type Telegram = ReturnType<typeof telegram>;

/** A Claude cloud session: its machine pauses when idle, so nothing there can wait for Telegram. */
export const isCloudSession = (env = process.env) => env.CLAUDE_CODE_REMOTE === "true";

/**
 * Reads FACTORY_TELEGRAM_BOT_TOKEN and FACTORY_TELEGRAM_OWNER_ID; undefined when not configured or switched off
 * (switch.ts). In a cloud session the bot only sends (src/telegram/alert.ts asks for that with "send"); for everything
 * that waits for an answer it counts as not configured, so the session asks instead.
 */
export function telegramConfigFromEnv(
  env = process.env,
  use: "send" | "chat" = "chat",
): TelegramConfig | undefined {
  if (telegramOff(env)) return undefined;
  if (use === "chat" && isCloudSession(env)) return undefined;
  const token = env.FACTORY_TELEGRAM_BOT_TOKEN;
  const owner = Number(env.FACTORY_TELEGRAM_OWNER_ID);
  if (!token || !Number.isSafeInteger(owner) || owner <= 0) return undefined;
  return { token, ownerId: owner };
}
