// How much of the coding agent's subscription is used (its session and week limits).
export interface UsageLevel {
  label: string;
  percent: number;
  resets?: string;
}

/** Reads the percentages from Claude Code's /usage text ("Current session: 10% used · … · resets Dec 19 at 4pm"). */
export function parseUsage(text: string): UsageLevel[] {
  const out: UsageLevel[] = [];
  for (const line of text.split("\n")) {
    const m = /^(Current [^:]+):\s*(\d+)% used(?:.*?resets ([^·\n]+))?/.exec(line.trim());
    if (m) out.push({ label: m[1]!, percent: Number(m[2]), resets: m[3]?.trim() });
  }
  return out;
}

/**
 * The limits at or above `max` percent that would stop a job on `models`. A limit for one model ("Current week
 * (Fable)") counts only when the job uses that model.
 */
export function limitsReached(levels: UsageLevel[], max: number, models: string[]): UsageLevel[] {
  return levels.filter((l) => {
    const scope = /\(([^)]+)\)/.exec(l.label)?.[1]?.toLowerCase();
    return l.percent >= max && (!scope || scope === "all models" || models.includes(scope));
  });
}
