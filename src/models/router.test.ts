import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeProvider } from "./fake.js";
import type { ChatRequest, ModelProvider } from "./gateway.js";
import { ModelError } from "./openai-compatible.js";
import { createRouter, routerFromEnv, RoutingError } from "./router.js";
import type { Routing } from "./routing.js";

const routing: Routing = {
  capabilities: { coding: ["v/a", "v/b", "v/c", "v/a"] },
  tasks: { solo: ["v/c"] },
};
const ask = { capability: "coding" as const, messages: [{ role: "user" as const, content: "add a test" }] };

/** The fake provider, but `fail` models throw (or hang) and every call is recorded. */
function flaky(fail: Record<string, "429" | "error" | "hang">) {
  const calls: string[] = [];
  const fake = fakeProvider();
  const provider: ModelProvider = {
    name: "flaky",
    chat(req: ChatRequest) {
      calls.push(req.model);
      const how = fail[req.model];
      if (how === "429") return Promise.reject(new ModelError(`t ${req.model}: HTTP 429: rate limited`));
      if (how === "error") return Promise.reject(new ModelError(`t ${req.model}: HTTP 500: down`));
      if (how === "hang") return new Promise(() => {});
      return fake.chat(req);
    },
  };
  return { provider, calls };
}

function setup(fail: Record<string, "429" | "error" | "hang">) {
  const log = join(mkdtempSync(join(tmpdir(), "router-")), "usage.jsonl");
  const sleeps: number[] = [];
  const { provider, calls } = flaky(fail);
  const router = createRouter({
    routing,
    provider,
    log,
    backoffMs: 100,
    timeoutMs: 20,
    sleep: async (ms) => void sleeps.push(ms),
  });
  const lines = () =>
    readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  return { router, calls, sleeps, lines };
}

describe("createRouter", () => {
  it("answers from the first model without a fallback", async () => {
    const { router, calls, sleeps } = setup({});
    expect((await router.chat(ask)).model).toBe("v/a");
    expect(calls).toEqual(["v/a"]);
    expect(sleeps).toEqual([]);
  });

  it("falls back on a rate limit, an error and a timeout, with growing backoff, logging each", async () => {
    const { router, calls, sleeps, lines } = setup({ "v/a": "429", "v/b": "hang" });
    expect((await router.chat(ask)).model).toBe("v/c");
    expect(calls).toEqual(["v/a", "v/b", "v/c"]);
    expect(sleeps).toEqual([100, 200]);
    expect(lines()).toMatchObject([
      {
        event: "fallback",
        capability: "coding",
        from: "v/a",
        to: "v/b",
        reason: expect.stringMatching(/429/),
      },
      { event: "fallback", from: "v/b", to: "v/c", reason: "timed out after 20 ms" },
    ]);
  });

  it("reports a whole-chain failure once, trying each model once", async () => {
    const { router, calls } = setup({ "v/a": "error", "v/b": "429", "v/c": "error" });
    const err = await router.chat(ask).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RoutingError);
    expect((err as RoutingError).attempts.map((a) => a.model)).toEqual(["v/a", "v/b", "v/c"]);
    expect((err as Error).message).toMatch(
      /^No model answered coding: v\/a \(.*HTTP 500.*\); v\/b .*; v\/c /,
    );
    expect(calls).toEqual(["v/a", "v/b", "v/c"]);
  });

  it("uses a task's own list", async () => {
    const { router, calls } = setup({ "v/c": "error" });
    await expect(router.chat({ ...ask, task: "solo" })).rejects.toThrow(/No model answered task solo: v\/c/);
    expect(calls).toEqual(["v/c"]);
  });
});

describe("routerFromEnv", () => {
  it("routes through the configured provider and logs the call", async () => {
    const log = join(mkdtempSync(join(tmpdir(), "router-")), "usage.jsonl");
    const router = routerFromEnv(process.cwd(), undefined, {
      FACTORY_MODEL_PROVIDER: "fake",
      FACTORY_MODEL_USAGE_LOG: log,
    });
    const r = await router.chat({ capability: "docs", messages: [{ role: "user", content: "hi" }] });
    expect(JSON.parse(readFileSync(log, "utf8"))).toMatchObject({ provider: "fake", model: r.model });
  });
});
