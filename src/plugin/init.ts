// `factory init`: gives a project its factory home (src/projects/home.ts) with the policy files, templates and
// golden examples, and registers the project. Nothing of the factory is written into the project (lesson 42):
// the only project change is the neutral skills/ folder that .claude/skills links to.
// Existing files in the home are never overwritten: the project's own versions win.
// `factory migrate-out`: moves what older versions put into a project (factory/, .factory/, docs/decisions/) into
// its home, verifies the copies, and lists what the operator removes from the repository.
import {
  appendFileSync,
  cpSync,
  existsSync,
  globSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { addProject, loadRegister } from "../projects/register.js";
import { refreshHome } from "./refresh.js";

export { repoFromRemote } from "../projects/home.js";

export const INIT_ITEMS = ["decisions.yml", "activation.yml", "templates", "golden-examples"];
/** Files an OS leaves in folders; never copied. */
const OS_JUNK = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

export interface InitReport {
  home: string;
  copied: string[];
  kept: string[];
  /** Newer factory defaults a kept home took over: see refreshHome. */
  updated: string[];
  /** What happened with the project register (factory/projects.yml): see registerTarget. */
  register: string;
  /** What happened with the project skills folder: see linkSkills. */
  skills: string;
}

export interface RegisterTarget {
  /** The register file; without it the project is not registered. */
  file?: string;
  /** owner/name from the target's git remote; without it the project is not registered. */
  repo?: string;
  today: string;
}

/** Fills the project's factory home from `source` (the factory/ folder of the factory checkout). */
export function initProject(source: string, target: string, home: string, reg?: RegisterTarget): InitReport {
  const report: InitReport = { home, copied: [], kept: [], updated: [], register: "", skills: "" };
  mkdirSync(home, { recursive: true });
  for (const item of INIT_ITEMS) {
    const from = join(source, item);
    const to = join(home, item);
    if (!existsSync(from)) throw new Error(`factory source is missing ${item} (${from})`);
    if (existsSync(to)) {
      report.kept.push(item);
      continue;
    }
    cpSync(from, to, { recursive: true, filter: (src) => !OS_JUNK.has(basename(src)) });
    report.copied.push(item);
  }
  report.updated = refreshHome(source, home);
  report.register = registerTarget(target, reg);
  report.skills = linkSkills(target);
  return report;
}

/**
 * Writes the coding agent into the home's activation.yml when it names none, so jobs run on the agent the owner
 * works with. A setting that is already there is the owner's and stays.
 */
export function setAgent(home: string, agent?: string): string {
  const file = join(home, "activation.yml");
  if (/^orchestrator:/m.test(readFileSync(file, "utf8"))) return "kept";
  if (!agent) return "not detected: jobs run on Claude Code until activation.yml names an orchestrator";
  appendFileSync(
    file,
    `\n# The coding agent that runs this project's jobs (set by factory init).\norchestrator:\n  name: ${agent}\n`,
  );
  return `set to ${agent}`;
}

const SKILLS_README =
  "# Project skills\n\nOne folder per skill with a SKILL.md. `.claude/skills` links here, so Claude Code loads them,\n" +
  "and they can be edited here in sessions that may not write inside `.claude/`.\n";

/**
 * Project skills live in `skills/`, and `.claude/skills` is a symlink to it: Claude Code refuses Write/Edit inside
 * `.claude/` in headless runs, even with allow rules, so a job could not create or improve a skill otherwise.
 */
export function linkSkills(target: string): string {
  const link = join(target, ".claude", "skills");
  const dir = join(target, "skills");
  let existing: ReturnType<typeof lstatSync> | undefined;
  try {
    existing = lstatSync(link);
  } catch {
    existing = undefined;
  }
  if (existing?.isSymbolicLink()) return "kept: .claude/skills already links to a folder";
  if (existing)
    return "not linked: .claude/skills is a real folder; move it to skills/ and link it (ln -s ../skills .claude/skills) so jobs can edit skills";
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, "README.md"))) writeFileSync(join(dir, "README.md"), SKILLS_README);
  mkdirSync(join(target, ".claude"), { recursive: true });
  symlinkSync("../skills", link, "dir");
  return "linked: .claude/skills -> ../skills";
}

/** Adds the target to the project register once. Never fails init: the result says what happened. */
export function registerTarget(target: string, reg?: RegisterTarget): string {
  if (!reg?.file) return "not registered: no register file; run `factory projects add <owner/repo>`";
  if (!reg.repo) return "not registered: no GitHub remote (origin) found";
  const repo = reg.repo;
  try {
    const known = loadRegister(reg.file).find((p) => p.repo.toLowerCase() === repo.toLowerCase());
    if (known) return `already registered as ${known.name}`;
    const name = repo.split("/")[1] ?? basename(target);
    // Relative to the register, so the committed file holds no local home path.
    addProject(reg.file, {
      name,
      repo,
      path: relative(dirname(reg.file), target) || ".",
      status: "planned",
      started: reg.today,
    });
    return `registered as ${name} in ${reg.file}`;
  } catch (e) {
    return `not registered: ${(e as Error).message}`;
  }
}

/** The factory directory that ships with this CLI: `factory/` next to `bin/` (bundled) or the repo's (dev). */
export function factorySource(cliDir: string): string {
  for (const candidate of [join(cliDir, ".."), join(cliDir, "..", "factory")]) {
    if (existsSync(join(candidate, "decisions.yml"))) return candidate;
  }
  throw new Error(`cannot find the factory directory next to ${cliDir}`);
}

export interface MigrateReport {
  home: string;
  /** Project path → home path, every one verified byte for byte. */
  copied: { from: string; to: string }[];
  /** Copies whose content differs from the project's file (the home already had another version): not overwritten. */
  conflicts: string[];
  /** What the operator still removes or edits in the repository (git changes are theirs). */
  remove: string[];
  edit: string[];
}

/** Moves of older layouts: project path → path in the home. */
const MIGRATIONS: [string, string][] = [
  ["factory/activation.yml", "activation.yml"],
  ["factory/decisions.yml", "decisions.yml"],
  ["factory/kickoff.md", "kickoff.md"],
  ["factory/templates", "templates"],
  ["factory/golden-examples", "golden-examples"],
  [".factory/jobs", "jobs"],
  [".factory/runs", "runs"],
  [".factory/state", "state"],
];

function filesUnder(path: string): string[] {
  if (!statSync(path).isDirectory()) return [""];
  return readdirSync(path, { recursive: true, encoding: "utf8" })
    .filter((f) => statSync(join(path, f)).isFile() && !OS_JUNK.has(basename(f)))
    .sort();
}

/** A decision log the factory wrote (docs/decisions/NNNN-*.md with its fields), not a project's own ADR. */
function isFactoryDecisionLog(text: string): boolean {
  return /^- Event: `[a-z0-9_]+`$/m.test(text) && /^- Decided by: /m.test(text);
}

/**
 * Copies the factory's files out of a project into its home and verifies each copy. Files the home already holds
 * with the same content count as copied; different content is a conflict and is left alone. Touches nothing in
 * the project: the report lists what to remove there.
 */
export function migrateOut(target: string, home: string): MigrateReport {
  const report: MigrateReport = { home, copied: [], conflicts: [], remove: [], edit: [] };
  const copyFile = (from: string, to: string) => {
    const src = join(target, from);
    const dst = join(home, to);
    const data = readFileSync(src);
    if (existsSync(dst) && !readFileSync(dst).equals(data)) {
      // The project's own policy and kickoff win over the defaults `factory init` put in the home.
      const fromInit = /^(activation\.yml|decisions\.yml|templates\/|golden-examples\/)/.test(to);
      if (!fromInit) {
        report.conflicts.push(`${from} (home has another ${to})`);
        return;
      }
    }
    mkdirSync(dirname(dst), { recursive: true });
    writeFileSync(dst, data);
    if (!readFileSync(dst).equals(data)) throw new Error(`copy of ${from} to ${dst} does not match`);
    report.copied.push({ from, to: dst });
  };
  for (const [from, to] of MIGRATIONS) {
    const src = join(target, from);
    if (!existsSync(src)) continue;
    for (const f of filesUnder(src)) copyFile(f ? join(from, f) : from, f ? join(to, f) : to);
  }
  for (const f of globSync("docs/decisions/*.md", { cwd: target }).sort()) {
    if (isFactoryDecisionLog(readFileSync(join(target, f), "utf8")))
      copyFile(f, join("decision-log", basename(f)));
  }
  if (report.conflicts.length) return report;
  for (const p of ["factory", ".factory"]) if (existsSync(join(target, p))) report.remove.push(`${p}/`);
  const logs = report.copied.filter((c) => c.from.startsWith("docs/decisions/")).map((c) => c.from);
  report.remove.push(...logs);
  for (const file of [
    ".gitignore",
    ".prettierignore",
    "eslint.config.js",
    "eslint.config.mjs",
    ".eslintignore",
  ]) {
    if (existsSync(join(target, file)) && /\.?factory\//.test(readFileSync(join(target, file), "utf8")))
      report.edit.push(`${file}: drop the factory/ and .factory/ entries`);
  }
  for (const file of [join(".claude", "settings.json"), join(".claude", "settings.local.json")]) {
    if (
      existsSync(join(target, file)) &&
      /factory@|ai-factory/.test(readFileSync(join(target, file), "utf8"))
    )
      report.edit.push(`${file}: drop the factory plugin entries (enabledPlugins, marketplaces)`);
  }
  const readme = join(target, "skills", "README.md");
  if (existsSync(readme) && /headless jobs|factory/i.test(readFileSync(readme, "utf8")))
    report.edit.push(`skills/README.md: replace with neutral text (\`factory init\` writes it when missing)`);
  return report;
}
