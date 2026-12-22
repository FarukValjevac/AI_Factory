import { existsSync, mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ChatMessage } from "./gateway.js";
import { compact, openSession, prefixLength, saveSession, type Session, sessionsDir } from "./session.js";

const msg = (role: ChatMessage["role"], content: string): ChatMessage => ({ role, content });
const session = (messages: ChatMessage[]): Session => ({ id: "t", created: "", updated: "", messages });
const turns = (n: number) =>
  Array.from({ length: n }, (_, i) => [
    msg("user", `q${i} ${"x".repeat(50)}`),
    msg("assistant", `a${i}`),
  ]).flat();

describe("session store", () => {
  it("lives in the factory's state folder, not a project", () => {
    expect(sessionsDir({})).toBe(join(homedir(), ".local", "state", "ai-factory", "sessions"));
    expect(sessionsDir({ FACTORY_SESSIONS_DIR: "/x" })).toBe("/x");
  });

  it("saves and reopens a session, and refuses ids that could leave the folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "sessions-"));
    const s = openSession(dir, "job-42");
    expect(s.messages).toEqual([]);
    saveSession(dir, { ...s, messages: [msg("user", "hi")] });
    expect(openSession(dir, "job-42").messages).toEqual([msg("user", "hi")]);
    for (const bad of ["../x", "a/b", "..", ""])
      expect(() => openSession(dir, bad)).toThrow(/Bad session id/);
  });

  it("drops sessions unused for their time to live", () => {
    const dir = mkdtempSync(join(tmpdir(), "sessions-"));
    saveSession(dir, { ...openSession(dir, "old"), messages: [msg("user", "hi")] });
    const later = new Date(Date.now() + 2 * 3_600_000);
    expect(openSession(dir, "old", later, 3 * 3_600_000).messages).toHaveLength(1);
    expect(openSession(dir, "other", later, 3_600_000).messages).toEqual([]);
    expect(existsSync(join(dir, "old.json"))).toBe(false);
    expect(openSession(dir, "old", later, 3_600_000).messages).toEqual([]);
  });
});

describe("compact", () => {
  const never = () => Promise.reject(new Error("no summary expected"));

  it("leaves a session within the limit alone", async () => {
    const s = session(turns(3));
    expect(await compact(s, never, 10_000)).toBe(s);
  });

  it("keeps the prefix and the last exchange and summarises the middle", async () => {
    const all = [msg("system", "be brief"), ...turns(5)];
    let seen: ChatMessage[] = [];
    const out = await compact(
      session(all),
      (m) => {
        seen = m;
        return Promise.resolve("they asked five things");
      },
      100,
    );
    expect(prefixLength(all)).toBe(3);
    expect(out.messages.slice(0, 3)).toEqual(all.slice(0, 3));
    expect(seen).toEqual(all.slice(3, -2));
    expect(out.messages[3]).toEqual(
      msg("user", "Summary of the earlier part of this session:\nthey asked five things"),
    );
    expect(out.messages.slice(-2)).toEqual(all.slice(-2));
    expect(out.messages).toHaveLength(7);
  });

  it("cannot shorten a session with nothing between the prefix and the last exchange", async () => {
    const s = session(turns(2));
    expect(await compact(s, never, 10)).toBe(s);
  });
});
