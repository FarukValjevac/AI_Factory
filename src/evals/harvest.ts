// Checks for tasks harvested from a real commit: hidden tests must not depend on names the task text never gives.
import { dirname, join, normalize, basename } from "node:path";

const IMPORT_RE =
  /(?:import|export)\s[^'"]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;
const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", "/index.ts", "/index.js"];

/** Candidate repo paths for a relative import written in `file` (`./x.js` may be `x.ts` in TypeScript). */
export function importCandidates(file: string, spec: string): string[] {
  const joined = normalize(join(dirname(file), spec));
  const stem = joined.replace(/\.(m?js|jsx)$/, "");
  return [...new Set([joined, ...EXTENSIONS.map((e) => stem + e)])];
}

/**
 * Relative imports in the hidden tests that resolve to no file at the base commit (the solution adds them)
 * and whose module name the prompt never mentions. Each one is a likely unfair failure.
 */
export function unnamedImports(
  tests: { file: string; content: string }[],
  existsAtBase: (path: string) => boolean,
  prompt: string,
): string[] {
  const out = new Set<string>();
  for (const t of tests) {
    for (const m of t.content.matchAll(IMPORT_RE)) {
      const spec = m[1] ?? m[2];
      if (!spec) continue;
      const candidates = importCandidates(t.file, spec);
      if (candidates.some(existsAtBase)) continue;
      const name = basename(spec).replace(/\.(m?js|jsx|tsx?)$/, "");
      if (prompt.includes(name)) continue;
      out.add(candidates[0] ?? spec);
    }
  }
  return [...out].sort();
}
