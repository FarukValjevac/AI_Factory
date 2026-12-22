// Finds what the Context Gardener should look at: paths and commands the docs mention that no longer
// exist, near-duplicate rules, and ablation verdicts that say a piece of context does not earn its tokens.
// Each finding has an id that the Gardener's pull request cites as `Evidence: <id>`.
import { existsSync, globSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isProtected, type AblationConfig } from "../evals/ablate.js";

export type FindingKind = "stale-path" | "dead-command" | "duplicate" | "ablation";

export interface Finding {
  id: string;
  kind: FindingKind;
  summary: string;
  ref: string;
}

export function expandGlobs(root: string, patterns: string[]): string[] {
  return [...new Set(patterns.flatMap((p) => globSync(p, { cwd: root })))].sort();
}

const PATH =
  /`((?:\.claude|\.claude-plugin|\.github|docs|factory|plugin|src|scripts|tests|evals)\/[^`\s]*)`/g;

/** Folders that runs create (decision logs, eval results): mentioning them before they exist is fine. */
const GENERATED = ["docs/decisions/", "evals/results/"];

/**
 * Backticked repo paths that do not exist. Placeholders (`<job>`, `*`, `…`) are skipped, and so are golden
 * examples: their paths belong to the example project, not to this repo.
 */
export function stalePaths(root: string, files: string[]): Finding[] {
  const out: Finding[] = [];
  for (const file of files.filter((f) => !f.startsWith("factory/golden-examples/"))) {
    readFileSync(join(root, file), "utf8")
      .split("\n")
      .forEach((line, i) => {
        for (const m of line.matchAll(PATH)) {
          const raw = m[1] as string;
          if (/[<>*{}…]/.test(raw)) continue;
          // Inside a "quoted example" the path is made up, e.g. "Fixed: rounding in `src/money.ts:42`".
          if (line.slice(0, m.index).split('"').length % 2 === 0) continue;
          const path = raw.replace(/#.*$/, "").replace(/[.,:;)]+$/, "");
          if (!existsSync(join(root, path)) && !GENERATED.some((g) => path.startsWith(g)))
            out.push({
              id: `stale:${file}:${i + 1}`,
              kind: "stale-path",
              summary: `${file}:${i + 1} mentions \`${path}\`, which does not exist`,
              ref: file,
            });
        }
      });
  }
  return out;
}

/**
 * Doc lines that present a closed issue as open work: a line marked 🚧 or "Work:" that links it. Reported as
 * stale paths (the reference no longer says what is true); `closed` holds the repository's closed issue numbers.
 */
export function staleStatuses(root: string, files: string[], closed: Set<number>): Finding[] {
  const out: Finding[] = [];
  for (const file of files)
    readFileSync(join(root, file), "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (!/🚧|\bWork:/.test(line)) return;
        for (const m of line.matchAll(/\/issues\/(\d+)\b/g)) {
          const n = Number(m[1]);
          if (closed.has(n))
            out.push({
              id: `status:${file}:${i + 1}:${n}`,
              kind: "stale-path",
              summary: `${file}:${i + 1} presents #${n} as open work (🚧 or "Work:"), but #${n} is closed: say what is true now`,
              ref: file,
            });
        }
      });
  return out;
}

export interface KnownCommands {
  /** package.json scripts */
  scripts: string[];
  /** subcommands per CLI script name, e.g. { factory: ["decide", …], eval: ["run", …] } */
  subcommands: Record<string, string[]>;
}

/** Reads npm scripts and the subcommands the factory and eval CLIs handle. */
export function knownCommands(root: string): KnownCommands {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    scripts?: Record<string, string>;
  };
  const sub = (file: string, re: RegExp) =>
    existsSync(join(root, file))
      ? [...readFileSync(join(root, file), "utf8").matchAll(re)].map((m) => m[1] as string)
      : [];
  return {
    scripts: Object.keys(pkg.scripts ?? {}),
    subcommands: {
      factory: sub("scripts/factory.ts", /case "([\w-]+)"/g),
      // The eval CLI dispatches through a `const commands = { run, score: scoreCommand, ... }` table.
      eval: [
        ...(sub("scripts/eval.ts", /const commands\b[^{]*\{([^}]*)\}/g)[0] ?? "").matchAll(
          /^\s*([\w-]+)\s*[,:]/gm,
        ),
      ].map((m) => m[1] as string),
    },
  };
}

/** Documented `npm run <script> [-- <subcommand>]` and factory CLI calls (`node factory/bin/factory.mjs <sub>`, `node <cli> <sub>`) that would not run. */
export function deadCommands(root: string, files: string[], known: KnownCommands): Finding[] {
  const out: Finding[] = [];
  const dead = (file: string, line: number, cmd: string, why: string) =>
    out.push({
      id: `dead:${file}:${line}`,
      kind: "dead-command",
      summary: `${file}:${line} documents \`${cmd}\`: ${why}`,
      ref: file,
    });
  for (const file of files) {
    readFileSync(join(root, file), "utf8")
      .split("\n")
      .forEach((line, i) => {
        for (const m of line.matchAll(/npm run (?:-s )?([\w:-]+)(?: -- ([a-z][\w-]*))?/g)) {
          const [cmd, script, subcommand] = m as unknown as [string, string, string | undefined];
          if (!known.scripts.includes(script)) dead(file, i + 1, cmd, `no npm script "${script}"`);
          else if (subcommand && known.subcommands[script] && !known.subcommands[script].includes(subcommand))
            dead(file, i + 1, cmd, `"${script}" has no subcommand "${subcommand}"`);
        }
        for (const m of line.matchAll(/node (?:factory\/bin\/factory\.mjs|<cli>) ([a-z][\w-]*)/g)) {
          const subcommand = m[1] as string;
          if (!(known.subcommands.factory ?? []).includes(subcommand))
            dead(file, i + 1, m[0], `the factory CLI has no subcommand "${subcommand}"`);
        }
      });
  }
  return out;
}

const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );

/** Bullet rules (6+ words) that say nearly the same thing in two places: word overlap at or above `threshold`. */
export function duplicateRules(root: string, files: string[], threshold = 0.8): Finding[] {
  const rules: { file: string; line: number; text: string; w: Set<string> }[] = [];
  for (const file of files)
    readFileSync(join(root, file), "utf8")
      .split("\n")
      .forEach((l, i) => {
        const m = l.match(/^\s*(?:[-*]|\d+\.)\s+(.+)$/);
        const w = m ? words(m[1] as string) : new Set<string>();
        if (m && w.size >= 6) rules.push({ file, line: i + 1, text: (m[1] as string).trim(), w });
      });
  const out: Finding[] = [];
  for (let a = 0; a < rules.length; a++)
    for (let b = a + 1; b < rules.length; b++) {
      const x = rules[a]!;
      const y = rules[b]!;
      const shared = [...x.w].filter((w) => y.w.has(w)).length;
      if (shared / (x.w.size + y.w.size - shared) < threshold) continue;
      out.push({
        id: `duplicate:${x.file}:${x.line}+${y.file}:${y.line}`,
        kind: "duplicate",
        summary: `"${x.text.slice(0, 80)}" (${x.file}:${x.line}) ≈ ${y.file}:${y.line}`,
        ref: x.file,
      });
    }
  return out;
}

interface VerdictFile {
  piece: string;
  verdict: string;
  baseline: { mean: number; spread: number };
  without: { mean: number; spread: number };
}

/** Ablation verdicts that support removing a piece: `delete` (no effect) or `was-hurting`. Protected pieces never. */
export function ablationFindings(
  root: string,
  config: Pick<AblationConfig, "protected" | "min_effect">,
): Finding[] {
  const dir = join(root, "evals", "results", "ablations");
  if (!existsSync(dir)) return [];
  const out: Finding[] = [];
  for (const id of readdirSync(dir).sort()) {
    const file = join(dir, id, "verdict.json");
    if (!existsSync(file)) continue;
    const v = JSON.parse(readFileSync(file, "utf8")) as VerdictFile;
    if (!["delete", "was-hurting"].includes(v.verdict) || isProtected(v.piece, config)) continue;
    out.push({
      id: `ablation:${id}`,
      kind: "ablation",
      summary: `${v.piece}: ${v.verdict} (pass rate with ${v.baseline.mean.toFixed(2)} ± ${v.baseline.spread.toFixed(2)}, without ${v.without.mean.toFixed(2)} ± ${v.without.spread.toFixed(2)})`,
      ref: `evals/results/ablations/${id}/verdict.json`,
    });
  }
  return out;
}
