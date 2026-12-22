// Sessions for delegated tasks (`factory delegate --session <id>`): the conversation so far, kept in the factory's
// state folder, never in a project. The first exchange (and any system messages before it) never changes, so a
// provider can cache it; when the session grows past its limit, the middle is replaced by a summary; a session
// unused for its time to live is dropped.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ChatMessage } from "./gateway.js";

export interface Session {
  id: string;
  created: string;
  updated: string;
  messages: ChatMessage[];
}

export const SESSION_MAX_CHARS = 40_000;
export const SESSION_TTL_MS = 24 * 3_600_000;

/** FACTORY_SESSIONS_DIR, else ~/.local/state/ai-factory/sessions. */
export function sessionsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.FACTORY_SESSIONS_DIR || join(homedir(), ".local", "state", "ai-factory", "sessions");
}

const file = (dir: string, id: string) => join(dir, `${id}.json`);

/** The session `id`, or a new one when there is none or it expired. Drops every expired session in `dir`. */
export function openSession(dir: string, id: string, now = new Date(), ttlMs = SESSION_TTL_MS): Session {
  if (!/^[\w.-]{1,100}$/.test(id) || id.startsWith("."))
    throw new Error(`Bad session id ${id}: letters, digits, . _ - only`);
  if (existsSync(dir))
    for (const f of readdirSync(dir))
      if (f.endsWith(".json") && now.getTime() - statSync(join(dir, f)).mtimeMs > ttlMs) rmSync(join(dir, f));
  const at = now.toISOString();
  return existsSync(file(dir, id))
    ? (JSON.parse(readFileSync(file(dir, id), "utf8")) as Session)
    : { id, created: at, updated: at, messages: [] };
}

export function saveSession(dir: string, s: Session, now = new Date()): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file(dir, s.id), JSON.stringify({ ...s, updated: now.toISOString() }, null, 2), {
    mode: 0o600,
  });
}

/** The leading system messages and the first user/assistant exchange: never rewritten. */
export function prefixLength(messages: ChatMessage[]): number {
  const system = messages.findIndex((m) => m.role !== "system");
  return system < 0 ? messages.length : Math.min(messages.length, system + 2);
}

const chars = (messages: ChatMessage[]) => messages.reduce((n, m) => n + m.content.length, 0);

/**
 * Within `maxChars`: unchanged. Over it: the prefix, then a summary of everything between the prefix and the
 * last exchange (made by `summarize`), then the last exchange. A session with nothing in between stays as it is.
 */
export async function compact(
  s: Session,
  summarize: (messages: ChatMessage[]) => Promise<string>,
  maxChars = SESSION_MAX_CHARS,
): Promise<Session> {
  if (chars(s.messages) <= maxChars) return s;
  const head = s.messages.slice(0, prefixLength(s.messages));
  const middle = s.messages.slice(head.length, -2);
  if (!middle.length) return s;
  const summary = await summarize(middle);
  return {
    ...s,
    messages: [
      ...head,
      { role: "user", content: `Summary of the earlier part of this session:\n${summary}` },
      { role: "assistant", content: "Noted." },
      ...s.messages.slice(-2),
    ],
  };
}

/** The prompt for the `summaries` call that shortens a session. */
export function summaryPrompt(messages: ChatMessage[]): string {
  return (
    "Summarise this conversation in under 300 words. Keep facts, decisions, names and open questions; drop chatter.\n\n" +
    messages.map((m) => `${m.role}: ${m.content}`).join("\n\n")
  );
}
