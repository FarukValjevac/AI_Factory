// A provider that runs `claude -p` (#389): the owner's Claude subscription, no API key and no OpenRouter credit. Text
// only; the prompt goes in on stdin and the run starts in a temporary folder, so no project's settings or hooks load.
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { tmpdir } from "node:os";
import type { ModelProvider } from "./gateway.js";

/** Leaves out Claude Code's own prompt, tools, skills, MCP servers and settings: 32,216 input tokens became 912. */
const SLIM = [
  "--system-prompt",
  "Answer the request with the answer only.",
  "--tools",
  "",
  "--strict-mcp-config",
  "--disable-slash-commands",
  "--setting-sources",
  "",
];

type Run = (args: string[], input: string) => Pick<SpawnSyncReturns<string>, "status" | "stdout" | "stderr">;

const run: Run = (args, input) =>
  spawnSync("claude", args, { input, cwd: tmpdir(), encoding: "utf8", timeout: 180_000 });

/** `model` is a Claude Code model name or alias, e.g. `haiku` (always the newest Haiku). */
export function claudeCliProvider(exec: Run = run): ModelProvider {
  return {
    name: "claude-cli",
    async chat(req) {
      const prompt = req.messages.map((m) => m.content).join("\n\n");
      const r = exec(
        ["-p", "--model", req.model, "--output-format", "json", "--no-session-persistence", ...SLIM],
        prompt,
      );
      if (r.status !== 0)
        throw new Error(`claude -p exited ${r.status}: ${(r.stderr || r.stdout).slice(0, 300)}`);
      const j = JSON.parse(r.stdout) as {
        result?: string;
        is_error?: boolean;
        total_cost_usd?: number;
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
          cache_read_input_tokens?: number;
          cache_creation_input_tokens?: number;
        };
        modelUsage?: Record<string, unknown>;
      };
      if (j.is_error || typeof j.result !== "string")
        throw new Error(`claude -p failed: ${r.stdout.slice(0, 300)}`);
      return {
        text: j.result,
        model: Object.keys(j.modelUsage ?? {})[0] ?? req.model,
        // The prompt is written to the cache, so most of it is counted there.
        input: (j.usage?.input_tokens ?? 0) + (j.usage?.cache_creation_input_tokens ?? 0),
        output: j.usage?.output_tokens ?? 0,
        cacheRead: j.usage?.cache_read_input_tokens ?? 0,
        costUsd: j.total_cost_usd ?? 0,
      };
    },
  };
}
