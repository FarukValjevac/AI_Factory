// Claude Code as the orchestrator: the reference runtime (docs/orchestrator-contract.md).
import { z } from "zod";
import type { RunOptions } from "../evals/run.js";
import type { Task } from "../evals/task.js";
import { parseStream } from "../usage/stream.js";
import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EVAL_PROMPT, type Runtime, type RunUsage } from "./runtime.js";
import { claudeCliProvider } from "../models/claude-cli.js";

export const DEFAULT_ALLOWED_TOOLS = [
  "Read",
  "Grep",
  "Glob",
  "Edit",
  "Write",
  "Agent",
  "TodoWrite",
  "Bash(npm run *)",
  "Bash(npm test *)",
  "Bash(npx vitest *)",
  "Bash(npx tsc *)",
  "Bash(git *)",
  "Bash(ls *)",
  "Bash(cat *)",
  "Bash(grep *)",
  "Bash(mkdir *)",
];

/** The subset of `claude -p --output-format json` this runner relies on. Unknown fields are ignored. */
export const ClaudeOutputSchema = z.object({
  subtype: z.string().optional(),
  is_error: z.boolean().optional(),
  num_turns: z.number().optional(),
  duration_ms: z.number().optional(),
  total_cost_usd: z.number().optional(),
  result: z.string().optional(),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
      cache_read_input_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().optional(),
    })
    .optional(),
});

export function buildClaudeArgs(task: Task, opts: RunOptions): string[] {
  const args = [
    "-p",
    task.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--max-budget-usd",
    String(task.budget_usd),
    "--agent",
    opts.agent ?? "lead",
    "--permission-mode",
    "acceptEdits",
    "--append-system-prompt",
    EVAL_PROMPT,
    "--allowedTools",
    ...(opts.allowedTools ?? DEFAULT_ALLOWED_TOOLS),
  ];
  if (opts.model) args.push("--model", opts.model);
  return args;
}

/** Parses what Claude Code prints (json or stream-json); output without a result counts as a failed run. */
export function parseClaudeOutput(stdout: string): RunUsage {
  const empty: RunUsage = {
    ok: false,
    subtype: "no_output",
    turns: 0,
    durationMs: 0,
    costUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    summary: stdout.slice(-500),
  };
  // json format: one object. stream-json: the last `result` event (cost and turns are cumulative).
  let raw: unknown;
  for (const line of stdout.trim().split("\n").reverse()) {
    try {
      const o = JSON.parse(line) as { type?: string };
      if (o.type === undefined || o.type === "result") {
        raw = o;
        break;
      }
    } catch {
      // not JSON: keep looking
    }
  }
  if (raw === undefined) return empty;
  const parsed = ClaudeOutputSchema.safeParse(raw);
  if (!parsed.success) return empty;
  const o = parsed.data;
  return {
    ok: !o.is_error && (o.subtype ?? "success") === "success",
    subtype: o.subtype ?? "unknown",
    turns: o.num_turns ?? 0,
    durationMs: o.duration_ms ?? 0,
    costUsd: o.total_cost_usd ?? 0,
    inputTokens: o.usage?.input_tokens ?? 0,
    outputTokens: o.usage?.output_tokens ?? 0,
    cacheReadTokens: o.usage?.cache_read_input_tokens ?? 0,
    cacheCreationTokens: o.usage?.cache_creation_input_tokens ?? 0,
    summary: (o.result ?? "").slice(0, 2000),
  };
}
/** `effort:` from each agent file's front matter, keyed by agent name ("lead" for lead.md). */
export function agentEfforts(work: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of globSync(".claude/agents/*.md", { cwd: work })) {
    const front = readFileSync(join(work, f), "utf8").match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
    const name = front.match(/^name:\s*(\S+)/m)?.[1];
    const effort = front.match(/^effort:\s*(\S+)/m)?.[1];
    if (name && effort) out[name] = effort;
  }
  return out;
}

/** Claude Code's /usage text: free (no model call), about 3 seconds. Undefined when it fails or nobody is logged in. */
export function claudePlanUsage(): string | undefined {
  const r = spawnSync("claude", ["-p", "/usage", "--output-format", "json", "--no-session-persistence"], {
    cwd: tmpdir(),
    encoding: "utf8",
    timeout: 120_000,
  });
  try {
    return r.status === 0 ? (JSON.parse(r.stdout) as { result?: string }).result : undefined;
  } catch {
    return undefined;
  }
}

export const claude: Runtime = {
  bin: "claude",
  // Aliases, so each level follows the newest model of its family.
  tiers: { strong: "opus", mid: "sonnet", cheap: "haiku" },
  ask: (req) => claudeCliProvider().chat(req),
  planUsage: claudePlanUsage,
  args: (task, opts) => buildClaudeArgs(task, opts),
  parse: (stdout, work) => ({
    usage: parseClaudeOutput(stdout),
    calls: parseStream(stdout, agentEfforts(work)).calls,
  }),
};
