// The off switch: FACTORY_TELEGRAM=off, in the environment or in ~/.config/ai-factory/.env. Then nothing is sent, asked
// or read over Telegram and every question is asked in the session, while the bot token and the owner ID stay in place.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";
import type { Telegram } from "./client.js";

const NAME = "FACTORY_TELEGRAM";
const LINE = new RegExp(`^\\s*(export\\s+)?${NAME}\\s*=`);

/** The file with this computer's settings; the CLI loads it at its start. */
export const settingsFile = () => join(homedir(), ".config", "ai-factory", ".env");

const saysOff = (value?: string) => /^\s*(off|no|false|0)\s*$/i.test(value ?? "");

export const telegramOff = (env = process.env) => saysOff(env[NAME]);

/** Reads the file again: a hub may have started before the switch was used. */
export const switchedOff = (file = settingsFile()): boolean =>
  existsSync(file) && saysOff(parseEnv(readFileSync(file, "utf8"))[NAME]);

export class SwitchedOffError extends Error {
  constructor() {
    super("Telegram is switched off");
  }
}

/**
 * A client that stops as soon as the owner switches Telegram off, also for a card or a job that started before: every
 * call looks first and throws SwitchedOffError, so the caller goes on as it does without a bot.
 */
export function untilSwitchedOff(tg: Telegram, off = switchedOff): Telegram {
  const look = () => {
    if (off()) throw new SwitchedOffError();
  };
  const guarded = Object.entries(tg).map(([name, call]) => [
    name,
    async (...a: unknown[]) => {
      look();
      const result = await (call as (...a: unknown[]) => Promise<unknown>)(...a);
      if (name === "getUpdates") look(); // a poll waits long
      return result;
    },
  ]);
  return Object.fromEntries(guarded) as Telegram;
}

/** Sets or removes the one line; everything else in the file stays as it is. */
export function switchTelegram(off: boolean, file = settingsFile()): void {
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const kept = text.split("\n").filter((l) => !LINE.test(l));
  while (kept.at(-1) === "") kept.pop();
  if (off) kept.push(`${NAME}=off`);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, kept.length ? kept.join("\n") + "\n" : "", { mode: 0o600 });
  chmodSync(file, 0o600);
}
