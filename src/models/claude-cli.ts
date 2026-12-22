// A provider that runs `claude -p` (#389): the owner's Claude subscription, no API key and no OpenRouter credit. Text
// and images; the input goes in on stdin and the run starts in a temporary folder, so no project's settings load.
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { tmpdir } from "node:os";
import type { Attachment, ChatRequest, ModelProvider } from "./gateway.js";

/** Leaves out Claude Code's own prompt, tools, skills, MCP servers and settings: 32,216 input tokens became 912. */
const SLIM = ["--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--setting-sources", ""];

type Run = (args: string[], input: string) => Pick<SpawnSyncReturns<string>, "status" | "stdout" | "stderr">;

const run: Run = (args, input) =>
  spawnSync("claude", args, { input, cwd: tmpdir(), encoding: "utf8", timeout: 180_000 });

function image(a: Attachment) {
  const m = a.type === "image_url" ? /^data:([^;]+);base64,(.+)$/s.exec(a.image_url.url) : null;
  if (!m) throw new Error("claude -p takes text and image files only, no audio");
  return { type: "image", source: { type: "base64", media_type: m[1], data: m[2] } };
}

/** The conversation as one user message; roles are named only when there is more than one message. */
function userMessage(req: ChatRequest): string {
  const talk = req.messages.filter((m) => m.role !== "system");
  const text =
    talk.length > 1
      ? talk.map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`).join("\n\n")
      : (talk[0]?.content ?? "");
  const content = [{ type: "text", text }, ...(req.attachments ?? []).map(image)];
  return JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n";
}

/** `model` is a Claude Code model name or alias, e.g. `haiku` (always the newest Haiku). */
export function claudeCliProvider(exec: Run = run): ModelProvider {
  return {
    name: "claude-cli",
    async chat(req) {
      const system = req.messages.filter((m) => m.role === "system").map((m) => m.content);
      const r = exec(
        [
          "-p",
          "--model",
          req.model,
          "--input-format",
          "stream-json",
          "--output-format",
          "stream-json",
          "--verbose",
          "--no-session-persistence",
          "--system-prompt",
          system.join("\n\n") || "Answer the request with the answer only.",
          ...SLIM,
        ],
        userMessage(req),
      );
      if (r.status !== 0)
        throw new Error(`claude -p exited ${r.status}: ${(r.stderr || r.stdout).slice(-300)}`);
      // The last line is the result event.
      const last = r.stdout.trim().split("\n").pop() ?? "";
      const j = JSON.parse(last) as {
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
        throw new Error(`claude -p failed: ${last.slice(0, 300)}`);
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
