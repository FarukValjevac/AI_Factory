// Per-call usage from `claude -p --output-format stream-json --verbose`.
// One API call can appear as several `assistant` events with the same message id; they are counted once.
// Subagent calls carry `parent_tool_use_id`, the id of the Agent tool call that started them.

export interface CallUsage {
  /** "lead" (the main session) or the subagent type, e.g. "implementer". */
  agent: string;
  /** One conversation: "lead", or the id of the Agent tool call that started the subagent. */
  instance: string;
  model: string;
  effort?: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
  costUsd: number;
}

export interface StreamSummary {
  calls: CallUsage[];
  /** The last `result` event (cost and turns are cumulative), or undefined when the run died early. */
  result?: Record<string, unknown>;
}

/** List price per million input tokens by family (current versions); output and cache are fixed multiples of it. */
const INPUT_PRICE: Record<string, number> = { opus: 4, sonnet: 2, haiku: 0.1 };
const OUTPUT_X = 5;
const CACHE_READ_X = 0.05;
const CACHE_WRITE_5M_X = 1.25;
const CACHE_WRITE_1H_X = 2;

interface RawUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
}

/** Estimated list-price cost of one call; 0 for a model without a known price. */
export function estimateCost(model: string, u: RawUsage): number {
  // shortcut: one price per family, so a new version is priced like the current one; update when prices change.
  const p = INPUT_PRICE[/^claude-(opus|sonnet|haiku)-/.exec(model)?.[1] ?? ""];
  if (p === undefined) return 0;
  const write1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const write5m =
    u.cache_creation?.ephemeral_5m_input_tokens ?? (u.cache_creation_input_tokens ?? 0) - write1h;
  const units =
    (u.input_tokens ?? 0) +
    (u.output_tokens ?? 0) * OUTPUT_X +
    (u.cache_read_input_tokens ?? 0) * CACHE_READ_X +
    write5m * CACHE_WRITE_5M_X +
    write1h * CACHE_WRITE_1H_X;
  return (units * p) / 1_000_000;
}

type Event = {
  type?: string;
  parent_tool_use_id?: string | null;
  message?: {
    id?: string;
    model?: string;
    usage?: RawUsage;
    content?: { type?: string; name?: string; id?: string; input?: { subagent_type?: string } }[];
  };
  total_cost_usd?: number;
};

export function parseStream(stdout: string, effortByAgent: Record<string, string> = {}): StreamSummary {
  const agentOfTool = new Map<string, string>();
  const calls = new Map<string, CallUsage>();
  let result: Record<string, unknown> | undefined;
  for (const line of stdout.split("\n")) {
    let e: Event;
    try {
      e = JSON.parse(line) as Event;
    } catch {
      continue;
    }
    if (e.type === "result") result = e as Record<string, unknown>;
    if (e.type !== "assistant" || !e.message) continue;
    const m = e.message;
    const agent = e.parent_tool_use_id ? (agentOfTool.get(e.parent_tool_use_id) ?? "subagent") : "lead";
    for (const block of m.content ?? []) {
      if (block.type === "tool_use" && block.name === "Agent" && block.id)
        agentOfTool.set(block.id, block.input?.subagent_type ?? "subagent");
    }
    if (!m.id || !m.usage || calls.has(m.id)) continue;
    const model = m.model ?? "unknown";
    calls.set(m.id, {
      agent,
      instance: e.parent_tool_use_id ?? "lead",
      model,
      effort: effortByAgent[agent],
      input: m.usage.input_tokens ?? 0,
      output: m.usage.output_tokens ?? 0,
      cacheRead: m.usage.cache_read_input_tokens ?? 0,
      cacheCreation: m.usage.cache_creation_input_tokens ?? 0,
      costUsd: estimateCost(model, m.usage),
    });
  }
  const list = [...calls.values()];
  // Scale the estimates so they add up to the cost Claude Code reports for the whole run.
  const total = typeof result?.total_cost_usd === "number" ? result.total_cost_usd : undefined;
  const estimated = list.reduce((s, c) => s + c.costUsd, 0);
  if (total !== undefined && estimated > 0) for (const c of list) c.costUsd = (c.costUsd * total) / estimated;
  return { calls: list, result };
}

export interface AgentTotals {
  calls: number;
  costUsd: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
}

export function totalsByAgent(calls: CallUsage[]): Record<string, AgentTotals> {
  const out: Record<string, AgentTotals> = {};
  for (const c of calls) {
    const t = (out[c.agent] ??= {
      calls: 0,
      costUsd: 0,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheCreation: 0,
    });
    t.calls++;
    t.costUsd += c.costUsd;
    t.input += c.input;
    t.output += c.output;
    t.cacheRead += c.cacheRead;
    t.cacheCreation += c.cacheCreation;
  }
  return out;
}

/**
 * Cache breaks: a conversation that keeps paying for its prefix. The first call of each conversation (the lead, or
 * one subagent run) writes the cache and is skipped; after that, `n` calls in a row with no cache read means something in the prefix changes between calls.
 */
export function findCacheBreaks(calls: CallUsage[], n = 3): string[] {
  const broken: string[] = [];
  const byAgent = new Map<string, CallUsage[]>();
  for (const c of calls) byAgent.set(c.instance, [...(byAgent.get(c.instance) ?? []), c]);
  for (const list of byAgent.values()) {
    const agent = list[0]?.agent ?? "unknown";
    let run = 0;
    for (const c of list.slice(1)) {
      run = c.cacheRead === 0 ? run + 1 : 0;
      if (run >= n) {
        if (!broken.includes(agent)) broken.push(agent);
        break;
      }
    }
  }
  return broken;
}
