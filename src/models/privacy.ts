// The input filter for models that may log or train on their inputs (privacy: may_train in models.yml): such a
// model never receives code, secrets or project data. The detector is deliberately eager: a false alarm costs
// a paid call, a miss leaks data.
// shortcut: pattern-based, no entropy check; add a real secret scanner's rules if a key type gets through.

/** Well-known key formats: specific enough to scan a whole repository with (src/audit/checks.ts). */
export const KEY_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/, // OpenAI, Anthropic, OpenRouter, Stripe style
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/, // Telegram bot token
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, // JWT
];

const SECRETS = [
  ...KEY_PATTERNS,
  /(?:api[_-]?key|secret|token|passw(?:or)?d)["']?\s*[:=]\s*["']?[^\s"']{8,}/i,
];

const CODE_LINE = new RegExp(
  [
    /^\s*import\s+(?:.+\s+from\s+|["'{*])/,
    /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|interface|type|enum)\b/,
    /\bfunction\s*\w*\s*\([^)]*\)\s*\{/,
    /^\s*(?:async\s+)?def\s+\w+\s*\(.*\)\s*(?:->.*)?:\s*$/,
    /^\s*class\s+\w+.*[:{]\s*$/,
    /^\s*(?:const|let|var)\s+[\w{[]+.*=/,
    /=>\s*[{(]?/,
    /^\s*#include\s*[<"]/,
    /^\s*(?:public|private|protected)\s+(?:static\s+)?[\w<>[\]]+\s+\w+\s*\(/,
    /^\s*(?:SELECT|INSERT|UPDATE|DELETE)\s.+\s(?:FROM|INTO|SET|WHERE)\s/i,
    /[;{}]\s*$/,
  ]
    .map((r) => r.source)
    .join("|"),
  "m",
);

// An absolute, home or relative path with at least two parts, or a relative path to a source file.
const PATH =
  /(?:^|[\s"'(`=])(?:~|\.{1,2})?\/[\w.-]+\/[\w./-]*|\b[\w-]+(?:\/[\w.-]+)+\.(?:ts|tsx|js|mjs|cjs|jsx|py|go|rs|java|kt|rb|php|cs|sql|sh|ya?ml|json|toml|env|md)\b/;

export type Sensitive = "secret" | "code" | "path";

/** What makes `text` unfit for a may_train model, if anything. */
export function sensitive(text: string): Sensitive | undefined {
  if (SECRETS.some((r) => r.test(text))) return "secret";
  if (text.includes("```") || CODE_LINE.test(text)) return "code";
  if (PATH.test(text)) return "path";
  return undefined;
}
