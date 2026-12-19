// `factory init`: gives a target repository the factory's policy files, templates and CLI, so the
// roles' relative paths (factory/decisions.yml, factory/templates/, factory/bin/factory.mjs) work there.
// Existing files are never overwritten: the project's own versions win.
import {
  appendFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { addProject, loadRegister } from "../projects/register.js";

export const INIT_ITEMS = ["decisions.yml", "activation.yml", "templates", "golden-examples", "bin"];
/** Files an OS leaves in folders; never copied into a project. */
const OS_JUNK = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);
const IGNORES = [".factory/runs/", ".factory/state/"];

export interface InitReport {
  copied: string[];
  kept: string[];
  gitignore: string[];
  /** What happened with the project register (factory/projects.yml): see registerTarget. */
  register: string;
  /** What happened with the project skills folder: see linkSkills. */
  skills: string;
}

export interface RegisterTarget {
  /** The register file (FACTORY_REGISTER); without it the project is not registered. */
  file?: string;
  /** owner/name from the target's git remote; without it the project is not registered. */
  repo?: string;
  today: string;
}

export function initProject(source: string, target: string, reg?: RegisterTarget): InitReport {
  const report: InitReport = { copied: [], kept: [], gitignore: [], register: "", skills: "" };
  for (const item of INIT_ITEMS) {
    const from = join(source, item);
    const to = join(target, "factory", item);
    if (!existsSync(from)) throw new Error(`factory source is missing ${item} (${from})`);
    if (existsSync(to)) {
      report.kept.push(`factory/${item}`);
      continue;
    }
    cpSync(from, to, { recursive: true, filter: (src) => !OS_JUNK.has(basename(src)) });
    report.copied.push(`factory/${item}`);
  }
  const gi = join(target, ".gitignore");
  const current = existsSync(gi) ? readFileSync(gi, "utf8") : "";
  const missing = IGNORES.filter((l) => !current.split("\n").includes(l));
  if (missing.length) {
    appendFileSync(gi, `${current && !current.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`);
    report.gitignore = missing;
  }
  report.register = registerTarget(target, reg);
  report.skills = linkSkills(target);
  return report;
}

const SKILLS_README =
  "# Project skills\n\nOne folder per skill with a SKILL.md. `.claude/skills` links here: Claude Code loads the skills\n" +
  "from there, and headless jobs, which may not write inside `.claude/`, edit them here.\n";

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
  if (!reg?.file)
    return "not registered: set FACTORY_REGISTER to the factory's projects.yml, or run `factory projects add <owner/repo>` there";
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

/** owner/name from a GitHub remote URL (https or ssh); undefined for anything else. */
export function repoFromRemote(url: string): string | undefined {
  return /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url.trim())?.[1];
}

/** The factory directory that ships with this CLI: `factory/` next to `bin/` (bundled) or the repo's (dev). */
export function factorySource(cliDir: string): string {
  for (const candidate of [join(cliDir, ".."), join(cliDir, "..", "factory")]) {
    if (existsSync(join(candidate, "decisions.yml"))) return candidate;
  }
  throw new Error(`cannot find the factory directory next to ${cliDir}`);
}
