import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addToInbox } from "./hub.js";
import { currentSession, leaveSession, newerBin, registerSession, takePrompts } from "./session.js";

const now = new Date();
const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), "sessions-"));
  const open = new Set<number>();
  const start = (pid: number, at: number) => {
    open.add(pid);
    registerSession(dir, { pid, at, project: `p${pid}`, bin: "b", version: "0.10.0" });
  };
  const take = (pid: number) => takePrompts(dir, pid, now, (p) => open.has(p)).map((i) => i.text);
  return { dir, open, start, take };
};

describe("sessions listening to Telegram", () => {
  it("hands a prompt to the newest session only, once", () => {
    const { dir, start, take } = setup();
    start(1, 100);
    start(2, 200);
    addToInbox(dir, "hello", now);
    expect(take(1)).toEqual([]);
    expect(take(2)).toEqual(["hello"]);
    expect(take(2)).toEqual([]);
  });

  it("lets the next session take over when the newest closes or crashes", () => {
    const { dir, open, start, take } = setup();
    start(1, 100);
    start(2, 200);
    start(3, 300);
    leaveSession(dir, 3);
    open.delete(2); // crashed: its file is still there
    addToInbox(dir, "after", now);
    expect(take(1)).toEqual(["after"]);
  });

  it("names the newest session's bundle only when it is newer than the hub", () => {
    const { dir, start } = setup();
    start(process.pid, 100);
    const s = currentSession(dir);
    expect([newerBin(s, "0.9.0"), newerBin(s, "0.10.0"), newerBin(s, "0.11.0")]).toEqual([
      "b",
      undefined,
      undefined,
    ]);
  });

  it("keeps a prompt sent while no session is open for the next one", () => {
    const { dir, start, take } = setup();
    expect(currentSession(dir)).toBeUndefined();
    addToInbox(dir, "waiting", now);
    start(1, 100);
    expect(take(1)).toEqual(["waiting"]);
  });
});
