// Ablation: remove one piece of context, re-run the evals, and decide whether the piece earns its tokens.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

export const AblationConfigSchema = z.object({
  /** Pass-rate change (0..1) that counts as a real effect when it exceeds the runs' spread. */
  min_effect: z.number().min(0).max(1),
  /** Pieces the evals cannot judge (security, data deletion). Never proposed for deletion. */
  protected: z.array(z.string()),
});
export type AblationConfig = z.infer<typeof AblationConfigSchema>;

export function loadAblationConfig(factoryRoot: string): AblationConfig {
  return AblationConfigSchema.parse(
    parse(readFileSync(join(factoryRoot, "factory", "ablation.yml"), "utf8")),
  );
}

/** A piece is a path (`.claude/agents/reviewer.md`) or a markdown section (`AGENTS.md#Pitfalls`). */
export function parsePiece(piece: string): { file: string; section?: string } {
  const i = piece.indexOf("#");
  return i < 0 ? { file: piece } : { file: piece.slice(0, i), section: piece.slice(i + 1) };
}

export function isProtected(piece: string, config: AblationConfig): boolean {
  const { file } = parsePiece(piece);
  return config.protected.some((p) => p === piece || p === file || file.startsWith(`${p}/`));
}

/** Removes a `## <heading>` section (up to the next heading of the same or higher level). */
export function removeSection(markdown: string, heading: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, "").trim() === heading);
  if (start < 0) throw new Error(`section "${heading}" not found`);
  const level = (lines[start]?.match(/^#+/)?.[0].length ?? 2) as number;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = lines[i]?.match(/^(#+)\s/);
    if (m && (m[1]?.length ?? 7) <= level) {
      end = i;
      break;
    }
  }
  return [...lines.slice(0, start), ...lines.slice(end)].join("\n");
}

/** Applies a section piece inside a prepared workdir. Path pieces are handled by excluding them from the copy. */
export function applySectionPiece(work: string, piece: string): void {
  const { file, section } = parsePiece(piece);
  if (!section) return;
  const path = join(work, file);
  writeFileSync(path, removeSection(readFileSync(path, "utf8"), section));
}

export interface Stats {
  mean: number;
  spread: number;
}

export function stats(values: number[]): Stats {
  if (!values.length) return { mean: 0, spread: 0 };
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  return { mean, spread: Math.sqrt(variance) };
}

export type Verdict = "keep" | "delete" | "was-hurting" | "keep (protected)";

/**
 * keep: removing it lowers the pass rate beyond noise. was-hurting: removing it raises the pass rate beyond noise.
 * delete: no measurable effect, so the tokens are not worth it. Protected pieces are always kept.
 */
export function verdict(
  baseline: number[],
  ablated: number[],
  config: AblationConfig,
  piece: string,
): Verdict {
  if (isProtected(piece, config)) return "keep (protected)";
  const b = stats(baseline);
  const a = stats(ablated);
  const noise = Math.max(config.min_effect, b.spread + a.spread);
  if (a.mean < b.mean - noise) return "keep";
  if (a.mean > b.mean + noise) return "was-hurting";
  return "delete";
}
