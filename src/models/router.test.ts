import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeProvider } from "./fake.js";
import type { ChatRequest, ModelProvider } from "./gateway.js";
import { ModelError } from "./openai-compatible.js";
import type { Model } from "./registry.js";
import { createRouter, type RouterOptions, routerFromEnv, RoutingError, spentToday } from "./router.js";
import type { Routing } from "./routing.js";

const routing: Routing = {
  aliases: {},
  tiers: {},
  capabilities: { coding: ["v/a", "v/b", "v/c", "v/a"] },
  tasks: { solo: ["v/c"], cheap: ["v/c", "v/a"] },
};
// v/a and v/b are paid, v/c is free and may train on its inputs.
const models = [
  { id: "v/a", paid: true, privacy: "no_training" },
  { id: "v/b", paid: true, privacy: "no_training" },
  { id: "v/c", paid: false, privacy: "may_train" },
] as Model[];
const NOW = new Date("2026-12-22T12:00:00Z");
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

function setup(
  fail: Record<string, "429" | "error" | "hang">,
  more: Partial<RouterOptions> = {},
  spent: { at: string; model: string; costUsd: number; product?: string }[] = [],
) {
  const log = join(mkdtempSync(join(tmpdir(), "router-")), "usage.jsonl");
  writeFileSync(log, spent.map((l) => JSON.stringify(l) + "\n").join(""));
  const sleeps: number[] = [];
  const { provider, calls } = flaky(fail);
  const router = createRouter({
    routing,
    models,
    provider,
    log,
    now: () => NOW,
    backoffMs: 100,
    timeoutMs: 20,
    sleep: async (ms) => void sleeps.push(ms),
    ...more,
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

describe("budgets and free-only", () => {
  const today = "2026-12-22T08:00:00.000Z";
  const capped = { ...routing, budgets: { model_daily_usd: 5, product_daily_usd: 10 } };

  it("adds up today's spend per model and product, ignoring other days and fallback lines", () => {
    const log = join(mkdtempSync(join(tmpdir(), "router-")), "usage.jsonl");
    const lines = [
      { at: today, model: "v/a", costUsd: 2, product: "p" },
      { at: today, model: "v/a", costUsd: 1 },
      { at: "2026-12-21T23:59:00.000Z", model: "v/a", costUsd: 50, product: "p" },
      { at: today, event: "fallback", from: "v/a", reason: "x" },
    ];
    writeFileSync(log, lines.map((l) => JSON.stringify(l)).join("\n") + "\nnot json\n");
    expect(spentToday(log, NOW)).toEqual({ models: { "v/a": 3 }, products: { p: 2 } });
  });

  it("skips a capped model without calling it or waiting, and logs the skip", async () => {
    const { router, calls, sleeps, lines } = setup({}, { routing: capped }, [
      { at: today, model: "v/a", costUsd: 5 },
    ]);
    expect((await router.chat(ask)).model).toBe("v/b");
    expect(calls).toEqual(["v/b"]);
    expect(sleeps).toEqual([]);
    expect(lines().at(-1)).toMatchObject({
      event: "fallback",
      from: "v/a",
      reason: "skipped, daily cap $5 reached",
    });
  });

  it("uses a model's own cap over the default", async () => {
    const own = { ...capped, budgets: { ...capped.budgets, models: { "v/a": 20 } } };
    const { router, calls } = setup({}, { routing: own }, [{ at: today, model: "v/a", costUsd: 5 }]);
    await router.chat(ask);
    expect(calls).toEqual(["v/a"]);
  });

  it("caps a product over all paid models but still lets it use free ones", async () => {
    const spent = [
      { at: today, model: "v/a", costUsd: 4, product: "shop" },
      { at: today, model: "v/b", costUsd: 4, product: "shop" },
      { at: today, model: "v/b", costUsd: 2, product: "shop" },
    ];
    const { router, calls } = setup({}, { routing: capped }, spent);
    expect((await router.chat({ ...ask, product: "shop" })).model).toBe("v/c");
    expect(calls).toEqual(["v/c"]);
    await router.chat({ ...ask, product: "blog" });
    expect(calls).toEqual(["v/c", "v/a"]);
  });

  it("free-only calls free models only, and stops when there is none", async () => {
    const { router, calls } = setup({}, { freeOnly: true });
    expect((await router.chat(ask)).model).toBe("v/c");
    const only = setup({}, { freeOnly: true, routing: { ...routing, tasks: { t: ["v/a", "v/b"] } } });
    await expect(only.router.chat({ ...ask, task: "t" })).rejects.toThrow(
      "No model answered task t: v/a (skipped, free-only: paid model); v/b (skipped, free-only: paid model)",
    );
    expect(calls).toEqual(["v/c"]);
    expect(only.calls).toEqual([]);
  });
});

describe("privacy", () => {
  const code = { role: "user" as const, content: "export function add(a: number, b: number) {" };

  it("sends plain text to a may_train model", async () => {
    const { router, calls } = setup({});
    expect((await router.chat({ ...ask, task: "cheap" })).model).toBe("v/c");
    expect(calls).toEqual(["v/c"]);
  });

  it("falls back from a may_train model to an allowed one on code or project data", async () => {
    const { router, calls, lines } = setup({});
    expect((await router.chat({ ...ask, task: "cheap", messages: [code] })).model).toBe("v/a");
    expect(lines()[0]).toMatchObject({ from: "v/c", reason: "skipped, may_train model, input has code" });
    expect((await router.chat({ ...ask, task: "cheap", projectData: true })).model).toBe("v/a");
    expect(calls).toEqual(["v/a", "v/a"]);
  });

  it("keeps attachments from may_train models: the filter cannot read them", async () => {
    const { router } = setup({});
    const attachments = [{ type: "image_url" as const, image_url: { url: "data:image/png;base64,AA==" } }];
    const r = await router.chat({ ...ask, task: "cheap", attachments });
    expect(r.model).toBe("v/a");
    expect(r.text).toContain("[image_url image/png]");
  });

  it("stops when only may_train models are left, without calling them", async () => {
    const { router, calls } = setup({ "v/a": "error" });
    const secret = { role: "user" as const, content: "token=" + "x".repeat(20) };
    await expect(router.chat({ ...ask, task: "cheap", messages: [secret] })).rejects.toThrow(
      /v\/c \(skipped, may_train model, input has secret\); v\/a \(.*HTTP 500/,
    );
    expect(calls).toEqual(["v/a"]);
  });
});

describe("routerFromEnv", () => {
  it("routes through the configured provider and logs the call", async () => {
    const log = join(mkdtempSync(join(tmpdir(), "router-")), "usage.jsonl");
    const router = routerFromEnv(process.cwd(), undefined, {
      FACTORY_MODEL_PROVIDER: "fake",
      FACTORY_MODEL_USAGE_LOG: log,
    });
    const r = await router.chat({
      capability: "docs",
      task: "commit-message",
      product: "shop",
      messages: [{ role: "user", content: "hi" }],
      maxTokens: 50,
      temperature: 0,
    });
    expect(JSON.parse(readFileSync(log, "utf8"))).toMatchObject({
      provider: "fake",
      model: r.model,
      capability: "docs",
      task: "commit-message",
      product: "shop",
      settings: { maxTokens: 50, temperature: 0 },
    });
  });
});
