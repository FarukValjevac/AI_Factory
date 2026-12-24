import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { alertOwner, alertText, sendAlert, sessionLink } from "./alert.js";
import { telegramConfigFromEnv } from "./client.js";

const card = {
  title: "Delete the old table?",
  context: "It holds <40> rows, see #7.",
  options: [{ label: "Delete it" }, { label: "Keep it" }],
  recommended: 1,
};
const bot = { FACTORY_TELEGRAM_BOT_TOKEN: "SECRET", FACTORY_TELEGRAM_OWNER_ID: "42" };
const cloud = { ...bot, CLAUDE_CODE_REMOTE: "true", CLAUDE_CODE_REMOTE_SESSION_ID: "cse_01Abc" };

describe("alerts from a cloud session", () => {
  it("says what is asked and links to the session", () => {
    const text = alertText("app", [card], sessionLink(cloud), "me/app");
    expect(text).toContain("<b>app</b> needs your decision");
    expect(text).toContain("&lt;40&gt; rows");
    expect(text).toContain("• Keep it (recommended)");
    expect(text).toContain('<a href="https://claude.ai/code/session_01Abc">Answer in Claude</a>');
    expect(text).toContain("Replies here in Telegram are not read.");
    expect(sessionLink({ CLAUDE_CODE_REMOTE_SESSION_ID: 'x"><b>' })).toBeUndefined();
  });

  it("lists only the titles when the questions do not fit one message", () => {
    const text = alertText("app", Array(9).fill({ ...card, context: "x".repeat(400) }));
    expect(text.length).toBeLessThan(4096);
    expect(text.match(/Delete the old table/g)).toHaveLength(9);
  });

  it("only sends, and only in a cloud session with a bot", () => {
    const sent: string[] = [];
    const send = (_: unknown, text: string) => void sent.push(text);
    expect(alertOwner("app", [card], undefined, bot, send)).toEqual({});
    expect(alertOwner("app", [card], undefined, { CLAUDE_CODE_REMOTE: "true" }, send)).toEqual({});
    expect(sent).toEqual([]);
    expect(alertOwner("app", [card], undefined, cloud, send)).toEqual({ alerted: true });
    expect(sent).toHaveLength(1);
    // Everything that waits for an answer sees no bot there; on a computer nothing changes.
    expect(telegramConfigFromEnv(cloud)).toBeUndefined();
    expect(telegramConfigFromEnv(bot)).toEqual({ token: "SECRET", ownerId: 42 });
  });

  it("reports a failed message without the token", () => {
    const error = sendAlert({ token: "SECRET", ownerId: 42, apiBase: "http://127.0.0.1:1" }, "x");
    expect(error).toMatch(/cannot be reached/);
    expect(error).not.toContain("SECRET");
  });
});

describe("questions of the CLI in a cloud session", () => {
  it.each([
    ["decide", ["decide", "card.json"]],
    ["decide with several cards", ["decide", "card.json", "card.json"]],
    ["kickoff", ["kickoff"]],
  ])("%s alerts through the proxy, then leaves the question to the session", async (_, args) => {
    const seen: string[] = [];
    const proxy = createServer().on("connect", (req, socket) => {
      seen.push(req.url ?? "");
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    });
    await once(proxy.listen(0, "127.0.0.1"), "listening");
    const home = mkdtempSync(join(tmpdir(), "alert-"));
    for (const f of ["decisions.yml", "activation.yml"]) cpSync(resolve("factory", f), join(home, f));
    writeFileSync(join(home, "card.json"), JSON.stringify({ ...card, event: "delete_data" }));
    const run = spawn(
      process.execPath,
      [resolve("factory/bin/factory.mjs"), ...args.map((a) => (a.endsWith(".json") ? join(home, a) : a))],
      {
        env: {
          ...process.env,
          ...cloud,
          HOME: home, // this computer may have Telegram switched off
          FACTORY_TELEGRAM: undefined,
          FACTORY_HOME: home,
          FACTORY_HEADLESS: "",
          https_proxy: undefined,
          no_proxy: undefined,
          NO_PROXY: undefined,
          HTTPS_PROXY: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
        },
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    let out = "";
    run.stdout.on("data", (d) => (out += d));
    const [code] = await once(run, "close");
    proxy.close();
    expect(code).toBe(3);
    expect(seen).toEqual(["api.telegram.org:443"]);
    expect(JSON.parse(out)).toMatchObject({ status: "not_configured", alerted: false });
    expect(out).not.toContain("SECRET");
    // No question stays open that nobody waits for.
    expect(existsSync(join(home, "state", "questions"))).toBe(false);
  });
});
