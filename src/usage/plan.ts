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

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The time meant by "Dec 19 at 4pm" or "3:10am (Europe/Vienna)", in this computer's time zone as Claude Code prints it. */
export function resetTime(text: string, now: Date): Date | undefined {
  const m =
    /^\s*(?:([a-z]{3})[a-z]*\.? (\d{1,2}),?(?: at)? )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?=\W|$)/i.exec(text);
  if (!m) return undefined;
  const [, month, day, hour, minute, half] = m;
  const h = half ? (Number(hour) % 12) + (half.toLowerCase() === "pm" ? 12 : 0) : Number(hour);
  if (!half && !minute) return undefined;
  // Read in the minute of the reset itself, the time is over but still the one meant.
  const over = now.getTime() - 5 * 60_000;
  const at = new Date(now);
  at.setHours(h, Number(minute ?? 0), 0, 0);
  if (!month) {
    if (at.getTime() <= over) at.setDate(at.getDate() + 1);
    return at;
  }
  const index = MONTHS.indexOf(month.toLowerCase());
  if (index < 0) return undefined;
  at.setMonth(index, Number(day));
  // Said in December about January.
  if (now.getTime() - at.getTime() > 180 * 86_400_000) at.setFullYear(at.getFullYear() + 1);
  return at.getTime() > over ? at : undefined;
}
