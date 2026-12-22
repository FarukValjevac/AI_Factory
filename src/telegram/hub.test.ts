import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Update } from "./client.js";
import {
  ackInbox,
  addToInbox,
  classifyIncoming,
  handOver,
  hubAlive,
  spoolGetUpdates,
  spoolUpdate,
  unacked,
  loadSaid,
  saveSaid,
  usageAlerts,
  usageSummary,
  writeHeartbeat,
} from "./hub.js";
import { parseUsage } from "../usage/plan.js";

const dir = () => mkdtempSync(join(tmpdir(), "hub-"));
const msg = (text: string, extra: object = {}): Update => ({
  update_id: 1,
  message: { message_id: 5, from: { id: 1 }, chat: { id: 1 }, text, ...extra },
});

const USAGE = `You are currently using your subscription to power your Claude Code usage

Current session: 92% used · 4h 20m of 5h · resets Dec 19 at 4pm (Europe/Vienna)
Current week (all models): 17% used · day 2 of 7 · resets Dec 25 at 3am (Europe/Vienna)
Current week (Fable): 100% used · resets Dec 25 at 3am (Europe/Vienna)

What's contributing to your usage?
Last 24h · 1403 requests`;

describe("hub heartbeat and spool", () => {
  it("is alive only while the heartbeat is fresh", () => {
    const d = dir();
    expect(hubAlive(d, new Date())).toBe(false);
    writeHeartbeat(d, new Date("2026-12-19T10:00:00Z"));
    expect(hubAlive(d, new Date("2026-12-19T10:01:00Z"))).toBe(true);
    expect(hubAlive(d, new Date("2026-12-19T10:05:00Z"))).toBe(false);
  });

  it("serves spooled updates like getUpdates: -1 skips the past, offsets are line numbers", async () => {
    const d = dir();
    spoolUpdate(d, msg("old"));
    const get = spoolGetUpdates(d, async () => undefined);
    const start = await get(-1, 0);
    expect(start).toEqual({ updates: [], nextOffset: 1 });
    spoolUpdate(d, msg("new"));
    const next = await get(start.nextOffset, 0);
    expect(next.updates.map((u) => u.message?.text)).toEqual(["new"]);
    expect(next.nextOffset).toBe(2);
    expect(await get(2, 0)).toEqual({ updates: [], nextOffset: 2 });
  });
});

describe("handOver", () => {
  it("confirms the handled updates and clears the heartbeat before the new hub starts", async () => {
    const d = dir();
    writeHeartbeat(d, new Date());
    const calls: string[] = [];
    await handOver(
      d,
      { getUpdates: async (o, t) => (calls.push(`getUpdates ${o} ${t}`), { updates: [], nextOffset: o }) },
      17,
      () => calls.push(`start, alive=${hubAlive(d, new Date())}`),
    );
    expect(calls).toEqual(["getUpdates 17 0", "start, alive=false"]);
  });
});

describe("classifyIncoming", () => {
  it("separates commands, prompts and card traffic", () => {
    expect(classifyIncoming(msg("/usage"))).toEqual({ kind: "command", name: "usage" });
    expect(classifyIncoming(msg("", { text: undefined, voice: { file_id: "F1" } }))).toEqual({
      kind: "voice",
      fileId: "F1",
      messageId: 5,
    });
    const tap = (data: string): Update => ({
      update_id: 2,
      callback_query: { id: "q", from: { id: 1 }, data, message: { message_id: 8, chat: { id: 1 } } },
    });
    expect(classifyIncoming(tap("voice:5:send"))).toEqual({
      kind: "voice-answer",
      voiceId: 5,
      send: true,
      callbackId: "q",
      messageId: 8,
    });
    expect(classifyIncoming(tap("voice:5:discard"))).toMatchObject({ kind: "voice-answer", send: false });
    expect(classifyIncoming(tap("card-1:0"))).toEqual({ kind: "ignore" });
    expect(classifyIncoming(msg("/jobs"))).toEqual({ kind: "command", name: "jobs" });
    expect(classifyIncoming(msg("/status@AI_factory_private_bot"))).toEqual({
      kind: "command",
      name: "status",
    });
    expect(classifyIncoming(msg("/start"))).toEqual({ kind: "command", name: "help" });
    expect(classifyIncoming(msg("  add a dark mode toggle  "))).toEqual({
      kind: "prompt",
      text: "add a dark mode toggle",
    });
    expect(classifyIncoming(msg("yes", { reply_to_message: { message_id: 3 } }))).toEqual({ kind: "ignore" });
    expect(
      classifyIncoming({ update_id: 2, callback_query: { id: "q", from: { id: 1 }, data: "c:0" } }),
    ).toEqual({
      kind: "ignore",
    });
  });
});

describe("inbox", () => {
  it("numbers prompts and reports the ones nobody picked up", () => {
    const d = dir();
    const t0 = new Date("2026-12-19T10:00:00Z");
    const a = addToInbox(d, "first", t0);
    const b = addToInbox(d, "second", t0);
    expect([a.id, b.id]).toEqual([1, 2]);
    ackInbox(d, 1, t0);
    const later = new Date("2026-12-19T10:06:00Z");
    expect(unacked(d, later, 5 * 60_000).map((i) => i.id)).toEqual([2]);
    expect(unacked(d, new Date("2026-12-19T10:01:00Z"), 5 * 60_000)).toEqual([]);
  });
});

describe("usage", () => {
  it("reads the limits from /usage and keeps the phone summary short", () => {
    expect(parseUsage(USAGE)).toEqual([
      { label: "Current session", percent: 92, resets: "Dec 19 at 4pm (Europe/Vienna)" },
      { label: "Current week (all models)", percent: 17, resets: "Dec 25 at 3am (Europe/Vienna)" },
      { label: "Current week (Fable)", percent: 100, resets: "Dec 25 at 3am (Europe/Vienna)" },
    ]);
    expect(usageSummary(USAGE)).not.toContain("contributing");
    expect(usageSummary(USAGE)).toContain("Current session: 92% used");
  });

  it("alerts once per threshold and window", () => {
    const sent = new Set<string>();
    const first = usageAlerts(parseUsage(USAGE), sent);
    expect(first).toHaveLength(2);
    expect(first[0]).toMatch(/^⚠️ Current session: 92%/);
    expect(first[1]).toMatch(/^⛔ Current week \(Fable\): usage limit reached/);
    expect(usageAlerts(parseUsage(USAGE), sent)).toEqual([]);
    const full = USAGE.replace("92% used", "100% used");
    expect(usageAlerts(parseUsage(full), sent)).toEqual([expect.stringMatching(/^⛔ Current session/)]);
  });

  it("is not repeated after the hub restarts", () => {
    const d = dir();
    const said = loadSaid(d);
    expect(usageAlerts(parseUsage(USAGE), said)).toHaveLength(2);
    said.add("prompt:7");
    saveSaid(d, said);
    const restarted = loadSaid(d);
    expect(usageAlerts(parseUsage(USAGE), restarted)).toEqual([]);
    expect(restarted.has("prompt:7")).toBe(true);
  });
});
