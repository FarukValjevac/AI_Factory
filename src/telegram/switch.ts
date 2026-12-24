// The off switch: FACTORY_TELEGRAM=off, in the environment or in ~/.config/ai-factory/.env. Then nothing is sent, asked
// or read over Telegram and every question is asked in the session, while the bot token and the owner ID stay in place.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";

const NAME = "FACTORY_TELEGRAM";
const LINE = new RegExp(`^\\s*(export\\s+)?${NAME}\\s*=`);

/** The file with this computer's settings; the CLI loads it at its start. */
export const settingsFile = () => join(homedir(), ".config", "ai-factory", ".env");

const saysOff = (value?: string) => /^\s*(off|no|false|0)\s*$/i.test(value ?? "");

export const telegramOff = (env = process.env) => saysOff(env[NAME]);

/** Reads the file again: a hub may have started before the switch was used. */
export const switchedOff = (file = settingsFile()): boolean =>
  existsSync(file) && saysOff(parseEnv(readFileSync(file, "utf8"))[NAME]);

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
