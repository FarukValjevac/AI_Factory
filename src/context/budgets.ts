import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

export const BudgetConfigSchema = z.object({
  budgets: z.array(z.object({ files: z.string().min(1), max_tokens: z.number().int().positive() })).min(1),
  /** Globs of files in the cached prompt prefix; checked for volatile content. */
  prefix_files: z.array(z.string().min(1)).default([]),
  roles: z.object({
    files: z.string().min(1),
    section: z.string().startsWith("#"),
    max_must_dos: z.number().int().positive(),
  }),
});
export type BudgetConfig = z.infer<typeof BudgetConfigSchema>;

/** Counts tokens in a text. `exact` is false when the count is an estimate. */
export type TokenCounter = (text: string) => Promise<{ tokens: number; exact: boolean }>;

/** Conservative offline estimate: over-counts rather than under-counts. */
export const estimateTokens: TokenCounter = async (text) => ({
  tokens: Math.ceil(text.length / 3.2),
  exact: false,
});

export interface Violation {
  file: string;
  kind: "tokens" | "must_dos";
  actual: number;
  limit: number;
  exact: boolean;
}

export interface FileReport {
  file: string;
  tokens: number;
  limit: number;
  exact: boolean;
}

export function loadBudgetConfig(root: string, path = "factory/context-budgets.yml"): BudgetConfig {
  return BudgetConfigSchema.parse(parse(readFileSync(join(root, path), "utf8")));
}

/** Counts the bullet points directly under `section` (until the next heading). */
export function countMustDos(markdown: string, section: string): number {
  const lines = markdown.split("\n");
  const start = lines.findIndex((l) => l.trim() === section);
  if (start === -1) return 0;
  let count = 0;
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line)) break;
    if (/^\s{0,1}[-*]\s+\S/.test(line) || /^\d+\.\s+\S/.test(line)) count++;
  }
  return count;
}

export async function checkBudgets(
  root: string,
  config: BudgetConfig,
  count: TokenCounter = estimateTokens,
): Promise<{ reports: FileReport[]; violations: Violation[] }> {
  const reports: FileReport[] = [];
  const violations: Violation[] = [];
  for (const rule of config.budgets) {
    for (const file of globSync(rule.files, { cwd: root }).sort()) {
      const { tokens, exact } = await count(readFileSync(join(root, file), "utf8"));
      reports.push({ file, tokens, limit: rule.max_tokens, exact });
      if (tokens > rule.max_tokens) {
        violations.push({ file, kind: "tokens", actual: tokens, limit: rule.max_tokens, exact });
      }
    }
  }
  for (const file of globSync(config.roles.files, { cwd: root }).sort()) {
    const n = countMustDos(readFileSync(join(root, file), "utf8"), config.roles.section);
    if (n > config.roles.max_must_dos) {
      violations.push({ file, kind: "must_dos", actual: n, limit: config.roles.max_must_dos, exact: true });
    }
  }
  return { reports, violations };
}
