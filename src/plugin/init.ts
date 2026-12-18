// `factory init`: gives a target repository the factory's policy files, templates and CLI, so the
// roles' relative paths (factory/decisions.yml, factory/templates/, factory/bin/factory.mjs) work there.
// Existing files are never overwritten: the project's own versions win.
import { appendFileSync, cpSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const INIT_ITEMS = ["decisions.yml", "activation.yml", "templates", "golden-examples", "bin"];
const IGNORES = [".factory/runs/", ".factory/state/"];

export interface InitReport {
  copied: string[];
  kept: string[];
  gitignore: string[];
}

export function initProject(source: string, target: string): InitReport {
  const report: InitReport = { copied: [], kept: [], gitignore: [] };
  for (const item of INIT_ITEMS) {
    const from = join(source, item);
    const to = join(target, "factory", item);
    if (!existsSync(from)) throw new Error(`factory source is missing ${item} (${from})`);
    if (existsSync(to)) {
      report.kept.push(`factory/${item}`);
      continue;
    }
    cpSync(from, to, { recursive: true });
    report.copied.push(`factory/${item}`);
  }
  const gi = join(target, ".gitignore");
  const current = existsSync(gi) ? readFileSync(gi, "utf8") : "";
  const missing = IGNORES.filter((l) => !current.split("\n").includes(l));
  if (missing.length) {
    appendFileSync(gi, `${current && !current.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`);
    report.gitignore = missing;
  }
  return report;
}

/** The factory directory that ships with this CLI: `factory/` next to `bin/` (bundled) or the repo's (dev). */
export function factorySource(cliDir: string): string {
  for (const candidate of [join(cliDir, ".."), join(cliDir, "..", "factory")]) {
    if (existsSync(join(candidate, "decisions.yml"))) return candidate;
  }
  throw new Error(`cannot find the factory directory next to ${cliDir}`);
}
