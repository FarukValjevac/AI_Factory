import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { providerFromEnv } from "./gateway.js";
import { openAICompatible } from "./openai-compatible.js";

const KEY = "sk-test-not-a-real-key-123";
let server: Server | undefined;
afterEach(() => server?.close());

/** A local OpenAI-compatible server: answers with `reply(body, request)`; no network. */
async function fake(
  reply: (body: Record<string, unknown>, req: IncomingMessage) => [number, unknown],
): Promise<string> {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const [status, json] = reply(JSON.parse(raw || "{}") as Record<string, unknown>, req);
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const addr = server.address();
  return `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/api/v1`;
}

const completion = {
  model: "vendor/model-a",
  choices: [{ message: { content: "hello" } }],
  usage: {
    prompt_tokens: 12,
    completion_tokens: 3,
    cost: 0.0004,
    prompt_tokens_details: { cached_tokens: 8 },
  },
};

describe("openAICompatible", () => {
  it("sends the request with the key as a bearer token and maps text, tokens and cost", async () => {
    let seen: { body?: Record<string, unknown>; auth?: string; path?: string } = {};
    const baseUrl = await fake((body, req) => {
      seen = { body, auth: req.headers.authorization, path: req.url };
      return [200, completion];
    });
    const p = openAICompatible({ name: "t", baseUrl, apiKey: KEY, extraBody: { usage: { include: true } } });
    const r = await p.chat({
      model: "vendor/model-a",
      messages: [{ role: "user", content: "hi" }],
      maxTokens: 5,
    });
    expect(r).toEqual({
      text: "hello",
      model: "vendor/model-a",
      input: 12,
      output: 3,
      cacheRead: 8,
      costUsd: 0.0004,
    });
    expect(seen.path).toBe("/api/v1/chat/completions");
    expect(seen.auth).toBe(`Bearer ${KEY}`);
    expect(seen.body).toMatchObject({ model: "vendor/model-a", max_tokens: 5, usage: { include: true } });
  });

  it("sends attachments as parts of the last user message and returns generated images", async () => {
    let body: Record<string, unknown> = {};
    const image = "data:image/png;base64,AA==";
    const baseUrl = await fake((b) => {
      body = b;
      return [
        200,
        { ...completion, choices: [{ message: { content: "ok", images: [{ image_url: { url: image } }] } }] },
      ];
    });
    const p = openAICompatible({ name: "t", baseUrl, apiKey: KEY });
    const audio = { type: "input_audio" as const, input_audio: { data: "AA==", format: "ogg" } };
    const r = await p.chat({
      model: "m",
      messages: [
        { role: "system", content: "be brief" },
        { role: "user", content: "what is this?" },
      ],
      attachments: [audio],
      modalities: ["image", "text"],
    });
    expect(body.modalities).toEqual(["image", "text"]);
    expect(body.messages).toEqual([
      { role: "system", content: "be brief" },
      { role: "user", content: [{ type: "text", text: "what is this?" }, audio] },
    ]);
    expect(r.images).toEqual([image]);
  });

  it("never puts the key in an error, even when the server echoes it", async () => {
    const baseUrl = await fake((_b, req) => [
      401,
      { error: { message: `bad key ${req.headers.authorization}` } },
    ]);
    const p = openAICompatible({ name: "t", baseUrl, apiKey: KEY });
    const err = await p.chat({ model: "m", messages: [] }).catch((e: Error) => e);
    expect(String((err as Error).message)).toMatch(/HTTP 401: bad key Bearer \[redacted\]/);
    expect(String((err as Error).message)).not.toContain(KEY);
  });

  it("reports a non-JSON answer as an error", async () => {
    server = createServer((_req, res) => res.writeHead(502).end("upstream down"));
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const p = openAICompatible({ name: "t", baseUrl: `http://127.0.0.1:${port}`, apiKey: KEY });
    await expect(p.chat({ model: "m", messages: [] })).rejects.toThrow(/HTTP 502: upstream down/);
  });
});

describe("providerFromEnv", () => {
  it("reads the key from the env file and logs every call's tokens and cost, without the key", async () => {
    const baseUrl = await fake(() => [200, completion]);
    const dir = mkdtempSync(join(tmpdir(), "gateway-"));
    writeFileSync(join(dir, ".env"), `FACTORY_OPENROUTER_API_KEY=${KEY}\n`);
    const log = join(dir, "usage.jsonl");
    const p = providerFromEnv(
      { FACTORY_OPENROUTER_BASE_URL: baseUrl, FACTORY_MODEL_USAGE_LOG: log },
      join(dir, ".env"),
    );
    await p.chat({ model: "vendor/model-a", messages: [{ role: "user", content: "hi" }] });
    const text = readFileSync(log, "utf8");
    expect(JSON.parse(text)).toMatchObject({
      provider: "openrouter",
      model: "vendor/model-a",
      input: 12,
      output: 3,
      cacheRead: 8,
      costUsd: 0.0004,
    });
    expect(text).not.toContain(KEY);
  });

  it("refuses to start without a key", () => {
    expect(() => providerFromEnv({}, "/nonexistent/.env")).toThrow(/FACTORY_OPENROUTER_API_KEY/);
  });

  it("sends local/ models to the local server, free, and the rest to OpenRouter", async () => {
    // One fake answers both base URLs; the path tells them apart.
    const seen: string[] = [];
    const baseUrl = await fake(
      (body, req) => (seen.push(`${req.url} ${String(body.model)}`), [200, completion]),
    );
    const local = baseUrl.replace("/api/v1", "/v1");
    const dir = mkdtempSync(join(tmpdir(), "gateway-"));
    const env = {
      FACTORY_OPENROUTER_API_KEY: KEY,
      FACTORY_OPENROUTER_BASE_URL: baseUrl,
      FACTORY_LOCAL_BASE_URL: local,
      FACTORY_MODEL_USAGE_LOG: join(dir, "usage.jsonl"),
    };
    const p = providerFromEnv(env, "/nonexistent/.env");
    const msg = [{ role: "user" as const, content: "hi" }];
    const r = await p.chat({ model: "local/qwen3:8b", messages: msg });
    expect(r).toMatchObject({ model: "local/qwen3:8b", costUsd: 0, input: 12 });
    expect((await p.chat({ model: "vendor/model-a", messages: msg })).costUsd).toBe(0.0004);
    expect(seen).toEqual(["/v1/chat/completions qwen3:8b", "/api/v1/chat/completions vendor/model-a"]);
    // Local only: no OpenRouter key needed.
    const only = providerFromEnv(
      { ...env, FACTORY_OPENROUTER_API_KEY: "", FACTORY_MODEL_PROVIDER: "local" },
      "/x",
    );
    expect((await only.chat({ model: "local/qwen3:8b", messages: msg })).costUsd).toBe(0);
    expect(() => providerFromEnv({ FACTORY_MODEL_PROVIDER: "local" }, "/x")).toThrow(
      /FACTORY_LOCAL_BASE_URL/,
    );
  });
});
