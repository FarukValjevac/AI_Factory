import { describe, expect, it } from "vitest";
import { claudeCliProvider } from "./claude-cli.js";

describe("claudeCliProvider", () => {
  it("sends the prompt on stdin and reads the answer, tokens and cost from claude's JSON", async () => {
    const seen: { args: string[]; input: string }[] = [];
    const out = {
      result: "Short.",
      total_cost_usd: 0.0012,
      usage: {
        input_tokens: 2,
        output_tokens: 40,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 898,
      },
      modelUsage: { "claude-haiku-5-5": {} },
    };
    const p = claudeCliProvider(
      (args, input) => (seen.push({ args, input }), { status: 0, stdout: JSON.stringify(out), stderr: "" }),
    );
    const r = await p.chat({ model: "haiku", messages: [{ role: "user", content: "Summarise: x" }] });
    expect(r).toEqual({
      text: "Short.",
      model: "claude-haiku-5-5",
      input: 900,
      output: 40,
      cacheRead: 0,
      costUsd: 0.0012,
    });
    expect(seen[0]).toEqual({
      args: expect.arrayContaining(["-p", "--model", "haiku", "--output-format", "json"]) as string[],
      input: "Summarise: x",
    });
    // Without these the call carries Claude Code's whole prompt.
    const args = seen[0]!.args;
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
    expect(args).toContain("--system-prompt");
  });

  it("throws when claude fails, so callers fall back", async () => {
    const failed = claudeCliProvider(() => ({ status: 1, stdout: "", stderr: "not logged in" }));
    await expect(failed.chat({ model: "haiku", messages: [] })).rejects.toThrow(/not logged in/);
    const err = claudeCliProvider(() => ({
      status: 0,
      stdout: JSON.stringify({ is_error: true, result: "limit" }),
      stderr: "",
    }));
    await expect(err.chat({ model: "haiku", messages: [] })).rejects.toThrow(/failed/);
  });
});
