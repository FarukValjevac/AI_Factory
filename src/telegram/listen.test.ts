import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FACTORY_VERSION } from "../version.js";
import type { Telegram, Update } from "./client.js";
import { hubAlive, readInbox, writeHeartbeat } from "./hub.js";
import { runListen } from "./listen.js";
import { registerSession } from "./session.js";

vi.mock("../runtimes/claude.js", async (original) => ({
  ...(await original<typeof import("../runtimes/claude.js")>()),
  claudePlanUsage: () => "nothing used",
}));

const other = process.pid + 1;
const message = (id: number, extra: object = { text: "Yes" }): Update => ({
  update_id: id,
  message: { message_id: 5, from: { id: 1 }, chat: { id: 1 }, ...extra },
});

let dir: string;
let said: string[];
let off: boolean;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "listen-"));
  said = [];
  off = false;
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`exit ${code}`);
  });
});
afterEach(() => vi.restoreAllMocks());

/** Runs a hub whose polls answer in turn; after the last one another hub takes over. Returns how often it polled. */
async function hub(...answers: (() => Update[])[]): Promise<number> {
  let polls = 0;
  const tg = {
    getUpdates: async () => {
      await new Promise((r) => setTimeout(r, 1)); // lets a test that never stops time out
      const updates = answers[polls++]?.() ?? [];
      if (polls > answers.length) writeHeartbeat(dir, new Date(), other);
      return { updates, nextOffset: 8 };
    },
    sendMessage: (html: string) => Promise.resolve(void said.push(html)),
  } as unknown as Telegram;
  const chat = () => Promise.reject(new Error("no model here"));
  const run = runListen({
    tg,
    dir,
    root: dir,
    bin: join(dir, "none"),
    projects: () => [],
    chat,
    off: () => off,
  });
  await expect(run).rejects.toThrow("exit 0");
  return polls;
}

it("saves a message once, also when Telegram hands it out again", async () => {
  await hub(
    () => [message(7)],
    () => [message(7), message(70)],
  );
  expect(readInbox(dir).map((i) => i.text)).toEqual(["Yes", "Yes"]);
  expect(said).toHaveLength(2);
});

it("leaves what it just received to the hub that took over during the poll", async () => {
  const polls = await hub(() => {
    writeHeartbeat(dir, new Date(), other);
    return [message(7)];
  });
  expect(polls).toBe(1);
  expect(readInbox(dir)).toEqual([]);
  expect(said).toEqual([]);
});

it("stops before it hands over to a newer version, so the other hub keeps its heartbeat", async () => {
  writeHeartbeat(dir, new Date(), other);
  const newer = join(dir, "newer.mjs");
  writeFileSync(newer, "");
  const version = `${Number(FACTORY_VERSION.split(".")[0]) + 1}.0.0`;
  registerSession(dir, { pid: process.pid, project: "app", at: 1, bin: newer, version });
  expect(await hub()).toBe(0);
  expect(hubAlive(dir, new Date())).toBe(true);
  expect(readFileSync(join(dir, "hub.json"), "utf8")).toContain(`${other}`);
});

it("goes on after a damaged line, and takes an unfinished voice message again", async () => {
  appendFileSync(join(dir, "updates.jsonl"), '{"update_id":6,"mess\n');
  const voice = message(9, { voice: { file_id: "f" } });
  await hub(
    () => [message(7), voice],
    () => [voice],
  );
  expect(readInbox(dir)).toHaveLength(1);
  expect(said.filter((s) => /voice/i.test(s))).toHaveLength(2);
});

it("stops when the owner switches Telegram off, and leaves the message for later", async () => {
  const polls = await hub(
    () => {
      off = true;
      return [message(7)];
    },
    () => [],
  );
  expect(polls).toBe(1);
  expect(readInbox(dir)).toEqual([]);
  expect(said).toEqual([]);
});
