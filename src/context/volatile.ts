// Finds content that changes between runs in files that form the stable prompt prefix.
// Anything volatile there (a date, a time, a generated id) gives every run a new prefix and
// defeats prompt caching. Volatile facts belong in the task message, after the cached prefix.
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface VolatileHit {
  file: string;
  line: number;
  rule: string;
  text: string;
}

export const VOLATILE_RULES: { rule: string; pattern: RegExp }[] = [
  { rule: "date", pattern: /\b(19|20)\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/ },
  { rule: "time of day", pattern: /\b([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?\b/ },
  { rule: "uuid", pattern: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i },
  {
    rule: "relative time",
    pattern: /\b(today is|as of (today|now)|last updated|generated (at|on)|right now it is)\b/i,
  },
  { rule: "command output in the prompt", pattern: /!`[^`]*`|\$\((date|git|hostname|whoami)\b/ },
];

/** Lines marked with this comment are skipped (e.g. a documented example of what not to do). */
export const IGNORE_MARKER = "prefix-check: ignore";

export function findVolatile(file: string, text: string): VolatileHit[] {
  const hits: VolatileHit[] = [];
  text.split("\n").forEach((line, i) => {
    if (line.includes(IGNORE_MARKER)) return;
    for (const { rule, pattern } of VOLATILE_RULES) {
      const m = line.match(pattern);
      if (m) hits.push({ file, line: i + 1, rule, text: m[0] });
    }
  });
  return hits;
}

export function checkPrefixFiles(root: string, patterns: string[]): { files: number; hits: VolatileHit[] } {
  const files = [...new Set(patterns.flatMap((p) => globSync(p, { cwd: root })))].sort();
  return {
    files: files.length,
    hits: files.flatMap((f) => findVolatile(f, readFileSync(join(root, f), "utf8"))),
  };
}
