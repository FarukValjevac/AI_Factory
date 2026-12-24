import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { Telegram, Update } from "./client.js";
import { hubAlive, readInbox, writeHeartbeat } from "./hub.js";
import { runListen } from "./listen.js";

vi.mock("../runtimes/claude.js", async (original) => ({
  ...(await original<typeof import("../runtimes/claude.js")>()),
  claudePlanUsage: () => "nothing used",
}));
afterEach(() => vi.restoreAllMocks());

it("saves a message once and stops when another hub took over", async () => {
  const dir = mkdtempSync(join(tmpdir(), "listen-"));
  const other = process.pid + 1;
  const yes: Update = {
    update_id: 7,
    message: { message_id: 5, from: { id: 1 }, chat: { id: 1 }, text: "Yes" },
  };
  let polls = 0;
  const said: string[] = [];
  const tg = {
    getUpdates: () => {
      // The third poll outlasts a sleep of the computer: meanwhile a session started a second hub.
      if (++polls === 3) writeHeartbeat(dir, new Date(), other);
      return Promise.resolve({ updates: [yes], nextOffset: 8 });
    },
    sendMessage: (html: string) => Promise.resolve(void said.push(html)),
  } as unknown as Telegram;
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`exit ${code}`);
  });

  const chat = () => Promise.reject(new Error("no model here"));
  const run = runListen({ tg, dir, root: dir, bin: join(dir, "none"), projects: () => [], chat });
  await expect(run).rejects.toThrow("exit 0");
  expect(polls).toBe(3);
  expect(readInbox(dir).map((i) => i.text)).toEqual(["Yes"]);
  expect(said).toHaveLength(1);
  expect(hubAlive(dir, new Date())).toBe(true);
});
