// A project's factory home: everything the factory keeps about a project, outside the project's repository.
// Nothing of the factory may be visible in a project it builds (lesson 42), so config (activation.yml,
// decisions.yml, kickoff.md, templates/, golden-examples/), job notes (jobs/), runs (runs/), state (state/) and the
// decision log (decision-log/) live in ~/.local/share/ai-factory/projects/<name>/ (FACTORY_HOME overrides it).
// Every path the factory reads or writes for a project goes through this file. .claude/hooks/lib/home.mjs is the
// same logic for the hooks (plain JS); a test keeps the two in step.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

/** Where the homes live: FACTORY_HOMES, else ~/.local/share/ai-factory/projects. */
export function homesBase(env: NodeJS.ProcessEnv = process.env): string {
  return env.FACTORY_HOMES
    ? resolve(env.FACTORY_HOMES)
    : join(homedir(), ".local", "share", "ai-factory", "projects");
}

function git(dir: string, ...args: string[]): string | undefined {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : undefined;
}

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

/**
 * The project for a directory: the main checkout of its git repository (a worktree resolves to the checkout it
 * belongs to), else the directory itself.
 */
export function projectRoot(dir: string): string {
  const common = git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (common && basename(common) === ".git") return dirname(common);
  return git(dir, "rev-parse", "--show-toplevel") ?? resolve(dir);
}

/** owner/name from a GitHub remote URL (https or ssh); undefined for anything else. */
export function repoFromRemote(url: string): string | undefined {
  return /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url.trim())?.[1];
}

/** owner/name of the project's origin remote, if it is on GitHub. */
export function remoteRepo(root: string): string | undefined {
  const url = git(root, "remote", "get-url", "origin");
  return url ? repoFromRemote(url) : undefined;
}

export interface RegisterEntry {
  name: string;
  repo: string;
  path?: string;
}

/** The register's entries, read without a schema (hooks share this reading; see home.mjs). */
export function readRegisterEntries(file: string): RegisterEntry[] {
  if (!existsSync(file)) return [];
  const out: RegisterEntry[] = [];
  for (const chunk of readFileSync(file, "utf8")
    .split(/^\s*-\s+/m)
    .slice(1)) {
    const field = (k: string) =>
      new RegExp(`^\\s*${k}:\\s*["']?([^"'\\n#]+?)["']?\\s*(#.*)?$`, "m").exec(chunk)?.[1];
    const name = field("name");
    const repo = field("repo");
    if (name && repo) out.push({ name, repo, path: field("path") });
  }
  return out;
}

/**
 * The project's name: its register entry (matched by checkout path, then by repo), else the GitHub repo name,
 * else the folder name.
 */
export function projectName(root: string, registerFile?: string): string {
  const entries = registerFile ? readRegisterEntries(registerFile) : [];
  const here = real(root);
  const byPath = entries.find(
    (e) =>
      e.path && real(isAbsolute(e.path) ? e.path : resolve(dirname(registerFile as string), e.path)) === here,
  );
  if (byPath) return byPath.name;
  const repo = remoteRepo(root);
  const byRepo = repo && entries.find((e) => e.repo.toLowerCase() === repo.toLowerCase());
  if (byRepo) return byRepo.name;
  return (repo?.split("/")[1] ?? basename(root)).replace(/[^\w.-]/g, "-");
}

/**
 * The factory's state database (queue, jobs, costs, decisions of every project): FACTORY_DB, else factory.db next to
 * the homes (~/.local/share/ai-factory/factory.db). Shared by all projects, for a cross-project view.
 */
export function stateDb(env: NodeJS.ProcessEnv = process.env): string {
  return env.FACTORY_DB ? resolve(env.FACTORY_DB) : join(dirname(homesBase(env)), "factory.db");
}

/** The project's factory home: FACTORY_HOME if set, else <homesBase>/<projectName>. */
export function factoryHome(
  root: string,
  registerFile?: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (env.FACTORY_HOME) return resolve(env.FACTORY_HOME);
  return join(homesBase(env), projectName(root, registerFile));
}

/** Where a Claude project keeps files between its cloud sessions. */
const PROJECT_STORAGE = "/mnt/project-files";

/**
 * Is the home kept after a cloud session? `stop`: the project has storage but the home is outside it, so settings and
 * notes would be lost; `warn`: this cloud session has no storage at all.
 */
export function storageProblem(
  home: string,
  cloud: boolean,
  storage = process.env.FACTORY_STORAGE ?? PROJECT_STORAGE,
): { stop?: string; warn?: string } {
  if (!cloud) return {};
  if (!existsSync(storage))
    return {
      warn: `This cloud session has no lasting storage: the settings and notes in ${home} are gone when it ends.`,
    };
  let there = resolve(home); // may not exist yet
  while (!existsSync(there) && dirname(there) !== there) there = dirname(there);
  if (isInside(storage, home) || isInside(real(storage), real(there))) return {};
  const set = `${process.env.FACTORY_HOME ? "Remove FACTORY_HOME and set" : "Set"} FACTORY_HOMES`;
  return {
    stop: `The settings and notes would be lost after this session: ${home} is outside this project's storage. ${set}=${join(storage, "factory", "projects")} in the cloud environment's variables and start a new session.`,
  };
}

/** Paths inside a home. */
export const home = {
  activation: (h: string) => join(h, "activation.yml"),
  decisions: (h: string) => join(h, "decisions.yml"),
  kickoff: (h: string) => join(h, "kickoff.md"),
  templates: (h: string) => join(h, "templates"),
  jobs: (h: string) => join(h, "jobs"),
  runs: (h: string) => join(h, "runs"),
  state: (h: string) => join(h, "state"),
  decisionLog: (h: string) => join(h, "decision-log"),
  audit: (h: string) => join(h, "audit"),
};

/** Is `path` inside `dir` (or `dir` itself)? */
export function isInside(dir: string, path: string): boolean {
  const d = resolve(dir);
  const p = resolve(path);
  return p === d || p.startsWith(`${d}/`);
}
