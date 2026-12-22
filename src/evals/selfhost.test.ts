import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { localProvider } from "../models/gateway.js";
import { localModels, type Model } from "../models/registry.js";
import { benchCapabilities, breakEven, fillReport, type CapRun } from "./selfhost.js";

let server: Server | undefined;
afterEach(() => server?.close());

/** A fake local OpenAI-compatible server (like Ollama at /v1): records the models asked for, answers "ok". */
async function fakeLocal(seen: string[]): Promise<string> {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw) as { model: string };
      seen.push(`${req.url} ${body.model}`);
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          model: body.model,
          choices: [{ message: { content: "ok" } }],
          usage: { prompt_tokens: 300, completion_tokens: 100 },
        }),
      );
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const addr = server.address();
  return `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/v1/`;
}

const reference = {
  id: "vendor/api-model",
  price: { input: 1, output: 5 },
  evals: { summaries: { score: 0.9, date: "2026-12-01", run: "summaries-ref" } },
} as unknown as Model;

describe("self-hosting kit", () => {
  it("runs a capability set on the local server, free, under the model's own name", async () => {
    const seen: string[] = [];
    const base = await fakeLocal(seen);
    let t = 0;
    const runs = await benchCapabilities(
      "evals",
      ["summaries"],
      "local/qwen3:8b",
      localProvider(base),
      () => (t += 500),
    );
    expect(seen[0]).toBe("/v1/chat/completions qwen3:8b");
    expect(seen).toHaveLength(10);
    expect(
      runs[0]!.results.every((r) => r.model === "local/qwen3:8b" && r.costUsd === 0 && r.output === 100),
    ).toBe(true);
    // Every case started and ended on the fake clock: 10 cases x 500 ms, plus the set's own two ticks.
    expect(runs[0]!.wallMs).toBe(10_500);
  });

  it("computes the break-even and fills every field of the report template", () => {
    // 10 cases in one hour, 300 input + 100 output tokens each; the reference costs (300 x 1 + 100 x 5) / 1M per case.
    const results = Array.from({ length: 10 }, (_, i) => ({
      id: `s0${i}`,
      model: "local/m",
      pass: i < 8,
      fails: [],
      costUsd: 0,
      ms: 1000,
      answer: "",
      input: 300,
      output: 100,
    }));
    const run: CapRun = { cap: "summaries", results, wallMs: 3_600_000 };
    const b = breakEven(run, 0.4, reference);
    expect(b).toMatchObject({ passed: 8, cases: 10, capacity: 10, gpuPerCase: 0.04, tokensPerHour: 4000 });
    expect(b.apiPerCase).toBeCloseTo(0.0008);
    expect(b.breakEvenPerHour).toBeCloseTo(500); // 0.4 / 0.0008: 50 x what this GPU can do, so it never pays
    const template = readFileSync("docs/self-hosting-report-template.md", "utf8");
    const report = fillReport(
      template,
      { model: "local/m", date: "2026-12-22", server: "s", scorecards: "x" },
      [run],
      0.4,
      reference,
    );
    expect(report).not.toMatch(/\{\{\w+\}\}/);
    expect(report).toContain(
      "| summaries | 8/10 | 0.90 (summaries-ref) | 1000 ms | 0.3 | 4,000 | $0.04 | $0.00080 | 500.0 cases/h (5000 % of capacity) |",
    );
    expect(fillReport("{{rows}}", {}, [run], 0, undefined)).toContain("always (no GPU cost)");
  });

  it("lists local models as free and private, only when a local server is set", () => {
    expect(localModels({ FACTORY_LOCAL_MODELS: "a" })).toEqual([]);
    const models = localModels({
      FACTORY_LOCAL_BASE_URL: "http://localhost:11434/v1",
      FACTORY_LOCAL_MODELS: "qwen3:8b, Qwen/Qwen3-8B",
    });
    expect(models.map((m) => [m.id, m.provider, m.paid, m.privacy])).toEqual([
      ["local/qwen3:8b", "local", false, "no_training"],
      ["local/Qwen/Qwen3-8B", "local", false, "no_training"],
    ]);
  });
});
