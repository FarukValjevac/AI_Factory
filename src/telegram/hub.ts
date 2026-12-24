// The Telegram hub (`factory listen`): the only process that polls the decision bot while it runs. It spools every
// update to a local file, so decision cards keep working (they read the spool instead of polling), passes the
// owner's free-text messages to the Claude session as prompts, answers /usage, /status and /jobs, warns the owner
// when the plan's usage runs out or a prompt is not picked up, and runs the watchdog (src/watchdog/).
import type { UsageLevel } from "../usage/plan.js";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Telegram, Update } from "./client.js";

export const HEARTBEAT_MAX_AGE_MS = 90_000;

/** Where the hub keeps its files: FACTORY_TELEGRAM_SPOOL, else ~/.local/state/ai-factory/telegram. */
export function spoolDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.FACTORY_TELEGRAM_SPOOL || join(homedir(), ".local", "state", "ai-factory", "telegram");
}

const file = (dir: string, name: string) => join(dir, name);

export function ensureSpool(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
}

export function writeHeartbeat(dir: string, now: Date, pid = process.pid): void {
  writeFileSync(file(dir, "hub.json"), JSON.stringify({ pid, at: now.toISOString() }) + "\n", {
    mode: 0o600,
  });
}

/** The process id of the hub that has written its heartbeat recently. */
function hubPid(dir: string, now: Date): number | undefined {
  try {
    const { pid, at } = JSON.parse(readFileSync(file(dir, "hub.json"), "utf8")) as {
      pid: number;
      at: string;
    };
    return now.getTime() - Date.parse(at) < HEARTBEAT_MAX_AGE_MS ? pid : undefined;
  } catch {
    return undefined;
  }
}

/** True while a hub has written its heartbeat recently. */
export const hubAlive = (dir: string, now: Date): boolean => hubPid(dir, now) !== undefined;

/** True when another hub took over, for example while this computer slept: two would answer every message twice. */
export function replaced(dir: string, now: Date, pid = process.pid): boolean {
  const current = hubPid(dir, now);
  return current !== undefined && current !== pid;
}

/**
 * Hands the hub over to a new process (the factory bundle changed): confirms the updates already handled, so the new
 * hub neither repeats nor loses any (Telegram redelivers what is unconfirmed), clears the heartbeat it would refuse to
 * start next to, and starts it. The caller exits afterwards.
 */
export async function handOver(
  dir: string,
  tg: Pick<Telegram, "getUpdates">,
  offset: number,
  start: () => void,
) {
  await tg.getUpdates(offset, 0);
  rmSync(file(dir, "hub.json"), { force: true });
  start();
}

export function spoolUpdate(dir: string, u: Update): void {
  appendFileSync(file(dir, "updates.jsonl"), JSON.stringify(u) + "\n", { mode: 0o600 });
}

function spooled(dir: string): Update[] {
  const f = file(dir, "updates.jsonl");
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Update);
}

/**
 * Was this update received before? Telegram hands it out again to a second hub, or when it was not confirmed. Looks at
 * the text, so a line cut off by a full disk or a crash does not stop the hub.
 */
export function isSpooled(dir: string, u: Update): boolean {
  const f = file(dir, "updates.jsonl");
  return existsSync(f) && new RegExp(`^\\{"update_id":${u.update_id}\\b`, "m").test(readFileSync(f, "utf8"));
}

/**
 * A getUpdates that reads the hub's spool instead of Telegram. Offsets are line numbers; -1 means "from now".
 * Waits up to the timeout for new lines, like a long poll.
 */
export function spoolGetUpdates(
  dir: string,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Telegram["getUpdates"] {
  return async (offset, timeoutSec = 25) => {
    if (offset < 0) return { updates: [], nextOffset: spooled(dir).length };
    const deadline = Date.now() + timeoutSec * 1000;
    for (;;) {
      const all = spooled(dir);
      if (all.length > offset || Date.now() >= deadline)
        return { updates: all.slice(offset), nextOffset: Math.max(offset, all.length) };
      await sleep(500);
    }
  };
}

export type Incoming =
  | { kind: "command"; name: "usage" | "status" | "jobs" | "help" }
  | { kind: "prompt"; text: string }
  | { kind: "voice"; fileId: string; messageId: number }
  | { kind: "voice-answer"; voiceId: number; send: boolean; callbackId: string; messageId?: number }
  | { kind: "ignore" };

/**
 * What the hub does with an update. Card taps and replies to cards belong to the card that is waiting; taps on a
 * transcript's buttons (`voice:<voice message id>:send|discard`, see voice.ts) belong to the hub.
 */
export function classifyIncoming(u: Update): Incoming {
  const cb = u.callback_query;
  const tap = /^voice:(\d+):(send|discard)$/.exec(cb?.data ?? "");
  if (cb && tap)
    return {
      kind: "voice-answer",
      voiceId: Number(tap[1]),
      send: tap[2] === "send",
      callbackId: cb.id,
      messageId: cb.message?.message_id,
    };
  const m = u.message;
  if (m?.voice && !m.reply_to_message)
    return { kind: "voice", fileId: m.voice.file_id, messageId: m.message_id };
  if (!m?.text || m.reply_to_message) return { kind: "ignore" };
  const text = m.text.trim();
  const cmd = /^\/(\w+)(@\w+)?\s*$/.exec(text)?.[1]?.toLowerCase();
  if (cmd === "usage" || cmd === "status" || cmd === "jobs" || cmd === "help")
    return { kind: "command", name: cmd };
  if (cmd === "start") return { kind: "command", name: "help" };
  return text ? { kind: "prompt", text } : { kind: "ignore" };
}

export interface InboxItem {
  id: number;
  at: string;
  text: string;
}

export function addToInbox(dir: string, text: string, now: Date): InboxItem {
  const items = readInbox(dir);
  const item = { id: (items.at(-1)?.id ?? 0) + 1, at: now.toISOString(), text };
  appendFileSync(file(dir, "inbox.jsonl"), JSON.stringify(item) + "\n", { mode: 0o600 });
  return item;
}

export function readInbox(dir: string): InboxItem[] {
  const f = file(dir, "inbox.jsonl");
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as InboxItem);
}

export function ackInbox(dir: string, id: number, now: Date): void {
  appendFileSync(file(dir, "acks.jsonl"), JSON.stringify({ id, at: now.toISOString() }) + "\n", {
    mode: 0o600,
  });
}

/** Prompts older than maxAgeMs that the session has not acknowledged. */
export function unacked(dir: string, now: Date, maxAgeMs: number): InboxItem[] {
  const f = file(dir, "acks.jsonl");
  const acked = new Set(
    existsSync(f)
      ? readFileSync(f, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => (JSON.parse(l) as { id: number }).id)
      : [],
  );
  return readInbox(dir).filter((i) => !acked.has(i.id) && now.getTime() - Date.parse(i.at) > maxAgeMs);
}

/**
 * What the owner was already told once: unanswered prompts and usage alerts. Kept in the spool folder, because the hub
 * restarts itself on every factory update and would repeat them.
 */
export function loadSaid(dir: string): Set<string> {
  const f = file(dir, "said.json");
  return new Set(existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as string[]) : []);
}

export function saveSaid(dir: string, said: Set<string>): void {
  writeFileSync(file(dir, "said.json"), JSON.stringify([...said]), { mode: 0o600 });
}

/** The part of /usage worth sending to a phone: the limits, without the per-session breakdown. */
export function usageSummary(text: string): string {
  const head = text.split(/\n\s*What's contributing/)[0] ?? text;
  return head.trim().slice(0, 1500);
}

/**
 * Alerts for usage levels that crossed 90% or 100% since the last check. `sent` remembers what was already said
 * per label and reset time, so each threshold is reported once per window.
 */
export function usageAlerts(levels: UsageLevel[], sent: Set<string>): string[] {
  const alerts: string[] = [];
  for (const l of levels) {
    for (const t of [100, 90]) {
      if (l.percent < t) continue;
      const key = `${l.label}|${l.resets ?? ""}|${t}`;
      if (!sent.has(key)) {
        sent.add(key);
        alerts.push(
          t === 100
            ? `⛔ ${l.label}: usage limit reached (${l.percent}%). Claude stops until it resets${l.resets ? ` (${l.resets})` : ""}.`
            : `⚠️ ${l.label}: ${l.percent}% of the usage limit used${l.resets ? `, resets ${l.resets}` : ""}.`,
        );
      }
      break;
    }
  }
  return alerts;
}

export const HELP_TEXT = [
  "<b>AI Factory</b>",
  "Write any message: it goes to the Claude session as a prompt.",
  "Voice message: you get the transcript back to send as a prompt or discard.",
  "/usage · Claude Code usage (session and week)",
  "/status · projects the factory works on",
  "/jobs · running jobs: project, issue, minutes, spend",
  "/help · this list",
  "Decision cards: tap a button, or reply to the card.",
].join("\n");
