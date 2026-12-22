import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// `factory delegate` end to end, through the committed bundle, with the fake provider and a throwaway HOME.
const cli = resolve("factory/bin/factory.mjs");

function delegate(args: string[], stdin = "", dir = mkdtempSync(join(tmpdir(), "delegate-"))) {
  const project = mkdtempSync(join(tmpdir(), "delegate-project-"));
  const rules = join(dir, "rules.yml");
  writeFileSync(
    rules,
    '- match: "build log"\n  reply: "Two tests failed in the parser."\n' +
      '- match: "Review this UI \\\\[image_url image/png\\\\]"\n  reply: "The green button is cut off at the right edge."\n',
  );
  const log = join(dir, "usage.jsonl");
  const r = spawnSync("node", [cli, "--project", project, "delegate", ...args], {
    cwd: project,
    input: stdin,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      FACTORY_MODEL_PROVIDER: "fake",
      FACTORY_FAKE_MODEL_RULES: rules,
      FACTORY_MODEL_USAGE_LOG: log,
    },
  });
  return { ...r, dir, log, project };
}

describe("factory delegate", () => {
  it("routes stdin to the capability's first model and logs the call", () => {
    const r = delegate(["summaries", "--task", "job-log", "--product", "demo"], "Summarise this build log");
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("Two tests failed in the parser.\n");
    expect(r.stderr).toMatch(/^delegate: \S+ · \d+ in, \d+ out, 0 cached · \$0\.0000/m);
    const line = JSON.parse(readFileSync(r.log, "utf8").trim()) as Record<string, unknown>;
    expect(line).toMatchObject({
      provider: "fake",
      capability: "summaries",
      task: "job-log",
      product: "demo",
    });
    expect(r.stderr).toContain(String(line.model));
  });

  it("reads --input and writes --out", () => {
    const dir = mkdtempSync(join(tmpdir(), "delegate-io-"));
    writeFileSync(join(dir, "in.txt"), "a build log to shorten");
    const out = join(dir, "out.txt");
    const r = delegate(["summaries", "--input", join(dir, "in.txt"), "--out", out]);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
    expect(readFileSync(out, "utf8")).toBe("Two tests failed in the parser.");
  });

  it("keeps a --session in the state folder, never in the project", () => {
    const first = delegate(["summaries", "--session", "job-7"], "first build log");
    const second = delegate(["summaries", "--session", "job-7"], "second build log", first.dir);
    expect(second.status).toBe(0);
    const file = join(first.dir, ".local", "state", "ai-factory", "sessions", "job-7.json");
    const s = JSON.parse(readFileSync(file, "utf8")) as { messages: { content: string }[] };
    expect(s.messages.map((m) => m.content)).toEqual([
      "first build log",
      "Two tests failed in the parser.",
      "second build log",
      "Two tests failed in the parser.",
    ]);
    expect(readdirSync(first.project)).toEqual([]);
    expect(readdirSync(second.project)).toEqual([]);
  });

  it("sends a screenshot to the vision model routed for image_understanding", () => {
    const shot = resolve("src/models/__fixtures__/screenshot.png");
    const r = delegate(["image_understanding", "--image", shot], "Review this UI");
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("The green button is cut off at the right edge.\n");
    const line = JSON.parse(readFileSync(r.log, "utf8").trim()) as Record<string, unknown>;
    // The first model in routing.yml's image_understanding list (sonnet).
    expect(line).toMatchObject({ capability: "image_understanding", model: "anthropic/claude-sonnet-5.6" });
  });

  it("saves a generated image with its prompt, outside the project, and logs the call", () => {
    const r = delegate(["image_generation"], "a flat green app icon");
    expect(r.status).toBe(0);
    const media = join(r.dir, ".local", "state", "ai-factory", "media");
    const png = r.stdout.trim(); // the fake answers a PNG
    expect(png.startsWith(media) && png.endsWith(".png")).toBe(true);
    expect(readFileSync(png).subarray(1, 4).toString()).toBe("PNG");
    expect(readFileSync(png.replace(/\.png$/, ".prompt.txt"), "utf8")).toBe("a flat green app icon");
    expect(readdirSync(r.project)).toEqual([]);
    const line = JSON.parse(readFileSync(r.log, "utf8").trim()) as Record<string, unknown>;
    expect(line).toMatchObject({
      capability: "image_generation",
      model: "google/gemini-nano-banana-3",
      costUsd: 0,
    });
  });

  it("rejects an unknown capability", () => {
    const r = delegate(["juggling"]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("capabilities: planning");
  });
});
