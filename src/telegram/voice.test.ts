import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fakeProvider } from "../models/fake.js";
import type { Model } from "../models/registry.js";
import { createRouter } from "../models/router.js";
import { telegram } from "./client.js";
import { transcribeVoice, transcriptMessage } from "./voice.js";

let server: Server | undefined;
afterEach(() => server?.close());

/** A fake Bot API: getFile answers a voice file path, and the file URL serves a few bytes. */
async function fakeBotApi(): Promise<{ base: string; paths: string[] }> {
  const paths: string[] = [];
  server = createServer((req, res) => {
    paths.push(req.url ?? "");
    if (req.url === "/botT/getFile")
      res.end(JSON.stringify({ ok: true, result: { file_id: "F1", file_path: "voice/file_7.oga" } }));
    else if (req.url === "/file/botT/voice/file_7.oga") res.end(Buffer.from("OggS fake opus"));
    else res.writeHead(404).end(JSON.stringify({ ok: false, description: "not found" }));
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const addr = server.address();
  return { base: `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`, paths };
}

describe("transcribeVoice", () => {
  it("downloads the voice file and has the speech model transcribe it as ogg", async () => {
    const { base, paths } = await fakeBotApi();
    const tg = telegram({ token: "T", ownerId: 42, apiBase: base });
    const router = createRouter({
      routing: { aliases: {}, tiers: {}, capabilities: { speech: ["v/speech"] }, tasks: {} },
      models: [{ id: "v/speech", paid: true, privacy: "no_training" }] as Model[],
      provider: fakeProvider([
        { match: "^Transcribe .* \\[input_audio ogg\\]$", reply: " add a dark mode toggle \n" },
      ]),
      log: join(mkdtempSync(join(tmpdir(), "voice-")), "usage.jsonl"),
    });
    expect(await transcribeVoice(tg, router.chat, "F1")).toBe("add a dark mode toggle");
    expect(paths).toEqual(["/botT/getFile", "/file/botT/voice/file_7.oga"]);
  });
});

describe("transcriptMessage", () => {
  it("shows the escaped transcript with send and discard buttons for that voice message", () => {
    const m = transcriptMessage(9, "use <b> tags");
    expect(m.html).toContain("use &lt;b&gt; tags");
    expect(m.markup.inline_keyboard[0]!.map((b) => b.callback_data)).toEqual([
      "voice:9:send",
      "voice:9:discard",
    ]);
  });
});
