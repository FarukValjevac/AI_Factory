import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeProvider } from "./fake.js";
import { providerFromEnv } from "./gateway.js";

const ask = (content: string, model = "vendor/m") => ({
  model,
  messages: [{ role: "user" as const, content }],
});

describe("fakeProvider", () => {
  it("answers from the first matching rule, per model, at no cost", async () => {
    const p = fakeProvider([
      { match: "plan", reply: "the plan from b", model: "vendor/b" },
      { match: "^plan", reply: "the plan" },
    ]);
    expect(await p.chat(ask("plan the work"))).toEqual({
      text: "the plan",
      model: "vendor/m",
      input: 4,
      output: 2,
      cacheRead: 0,
      costUsd: 0,
    });
    expect((await p.chat(ask("plan it", "vendor/b"))).text).toBe("the plan from b");
  });

  it("is deterministic without a rule", async () => {
    const p = fakeProvider();
    expect((await p.chat(ask("hi"))).text).toBe("fake answer from vendor/m: hi");
    expect(await p.chat(ask("hi"))).toEqual(await p.chat(ask("hi")));
  });
});

describe("FACTORY_MODEL_PROVIDER=fake", () => {
  it("is selected by config, reads rules from YAML, needs no key and logs each call", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fake-"));
    writeFileSync(join(dir, "rules.yml"), '- match: "review"\n  reply: "LGTM"\n');
    const log = join(dir, "usage.jsonl");
    const env = {
      FACTORY_MODEL_PROVIDER: "fake",
      FACTORY_FAKE_MODEL_RULES: join(dir, "rules.yml"),
      FACTORY_MODEL_USAGE_LOG: log,
    };
    const p = providerFromEnv(env, "/nonexistent/.env");
    expect(p.name).toBe("fake");
    expect((await p.chat(ask("review this"))).text).toBe("LGTM");
    expect(JSON.parse(readFileSync(log, "utf8"))).toMatchObject({ provider: "fake", costUsd: 0 });
  });

  it("refuses an unknown provider", () => {
    expect(() => providerFromEnv({ FACTORY_MODEL_PROVIDER: "nope" }, "/nonexistent/.env")).toThrow(/Unknown/);
  });

  it("simulates 2,000 parallel calls instantly and for free", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fake-"));
    const log = join(dir, "usage.jsonl");
    const p = providerFromEnv(
      { FACTORY_MODEL_PROVIDER: "fake", FACTORY_MODEL_USAGE_LOG: log },
      "/nonexistent/.env",
    );
    const results = await Promise.all(Array.from({ length: 2000 }, (_, i) => p.chat(ask(`task ${i}`))));
    expect(results.reduce((s, r) => s + r.costUsd, 0)).toBe(0);
    expect(readFileSync(log, "utf8").trim().split("\n")).toHaveLength(2000);
  });
});
