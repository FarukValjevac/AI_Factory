// OpenAI Codex CLI as the orchestrator: `codex exec --json` (docs/agent-runtimes.md).
// Guards without Claude Code's hooks: the workspace-write sandbox (writes only in the workdir, network off),
// approvals off so nothing waits for a human, and the git guard first on PATH.
import type { CallUsage } from "../usage/stream.js";
import { emptyUsage, gitGuard, inlinePrompt, jsonLines, type Runtime, type RunUsage } from "./runtime.js";

interface CodexUsage {
  input_tokens?: number;
  cached_input_tokens?: number;
  output_tokens?: number;
}

/**
 * Usage from `codex exec --json`: one `turn.completed` per turn with token counts (input includes the cached part).
 * Codex prints no price, and on a ChatGPT plan there is none: cost stays 0, tokens are kept.
 */
export function parseCodexOutput(stdout: string, model = "codex"): { usage: RunUsage; calls: CallUsage[] } {
  const usage = emptyUsage(stdout.slice(-500));
  const calls: CallUsage[] = [];
  let ended: string | undefined;
  for (const e of jsonLines(stdout)) {
    const item = e.item as { type?: string; text?: string } | undefined;
    if (e.type === "item.completed" && item?.type === "agent_message")
      usage.summary = (item.text ?? "").slice(0, 2000);
    if (e.type === "turn.failed" || e.type === "error") ended = "error";
    if (e.type !== "turn.completed") continue;
    ended ??= "success";
    const u = (e.usage ?? {}) as CodexUsage;
    const cached = u.cached_input_tokens ?? 0;
    const input = Math.max(0, (u.input_tokens ?? 0) - cached);
    calls.push({
      agent: "lead",
      instance: "lead",
      model,
      input,
      output: u.output_tokens ?? 0,
      cacheRead: cached,
      cacheCreation: 0,
      costUsd: 0,
    });
    usage.turns++;
    usage.inputTokens += input;
    usage.cacheReadTokens += cached;
    usage.outputTokens += u.output_tokens ?? 0;
  }
  if (ended) {
    usage.subtype = ended;
    usage.ok = ended === "success";
  }
  return { usage, calls };
}

export const codex: Runtime = {
  bin: "codex",
  args: (task, opts, work) => [
    "exec",
    "--json",
    "--ephemeral",
    "--sandbox",
    "workspace-write",
    "-c",
    'approval_policy="never"',
    "-c",
    "sandbox_workspace_write.network_access=false",
    "-C",
    work,
    ...(opts.model ? ["--model", opts.model] : []),
    inlinePrompt(task, work),
  ],
  env: (work) => ({ PATH: `${gitGuard(work)}:${process.env.PATH ?? ""}` }),
  parse: (stdout, _work, opts) => parseCodexOutput(stdout, opts.model),
  // A job pushes branches and opens pull requests, so the network stays on; the git guard keeps pushes off main.
  job: ({ prompt, root, home, dir, model }) => ({
    args: [
      "exec",
      "--json",
      "--ephemeral",
      "--sandbox",
      "workspace-write",
      "-c",
      'approval_policy="never"',
      "-c",
      "sandbox_workspace_write.network_access=true",
      "-C",
      root,
      "--add-dir",
      home,
      ...(model ? ["--model", model] : []),
      prompt,
    ],
    env: { PATH: `${gitGuard(dir)}:${process.env.PATH ?? ""}` },
  }),
};
