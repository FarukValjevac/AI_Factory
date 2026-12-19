// The project's factory home for the hooks: the same logic as src/projects/home.ts (a test keeps them in step).
// FACTORY_HOME if set (headless jobs always set it), else <FACTORY_HOMES or ~/.local/share/ai-factory/projects>/<name>.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function homesBase(env = process.env) {
  return env.FACTORY_HOMES
    ? resolve(env.FACTORY_HOMES)
    : join(homedir(), ".local", "share", "ai-factory", "projects");
}

function git(dir, ...args) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : undefined;
}

function real(p) {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

export function projectRoot(dir) {
  const common = git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir");
  if (common && basename(common) === ".git") return dirname(common);
  return git(dir, "rev-parse", "--show-toplevel") ?? resolve(dir);
}

function remoteRepo(root) {
  const url = git(root, "remote", "get-url", "origin");
  return url ? /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url.trim())?.[1] : undefined;
}

function readRegisterEntries(file) {
  if (!file || !existsSync(file)) return [];
  const out = [];
  for (const chunk of readFileSync(file, "utf8")
    .split(/^\s*-\s+/m)
    .slice(1)) {
    const field = (k) => new RegExp(`^\\s*${k}:\\s*["']?([^"'\\n#]+?)["']?\\s*(#.*)?$`, "m").exec(chunk)?.[1];
    const name = field("name");
    const repo = field("repo");
    if (name && repo) out.push({ name, repo, path: field("path") });
  }
  return out;
}

/** The register next to these hooks (the factory checkout's factory/projects.yml), or FACTORY_REGISTER. */
export function defaultRegister(env = process.env) {
  if (env.FACTORY_REGISTER) return resolve(env.FACTORY_REGISTER);
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "factory", "projects.yml");
}

export function projectName(root, registerFile) {
  const entries = readRegisterEntries(registerFile);
  const here = real(root);
  const byPath = entries.find(
    (e) => e.path && real(isAbsolute(e.path) ? e.path : resolve(dirname(registerFile), e.path)) === here,
  );
  if (byPath) return byPath.name;
  const repo = remoteRepo(root);
  const byRepo = repo && entries.find((e) => e.repo.toLowerCase() === repo.toLowerCase());
  if (byRepo) return byRepo.name;
  return (repo?.split("/")[1] ?? basename(root)).replace(/[^\w.-]/g, "-");
}

export function factoryHome(root, registerFile = defaultRegister(), env = process.env) {
  if (env.FACTORY_HOME) return resolve(env.FACTORY_HOME);
  return join(homesBase(env), projectName(root, registerFile));
}

/** Is this checkout the factory itself (where factory words are the subject, not a leak)? */
export function isFactoryRepo(root) {
  try {
    const manifest = JSON.parse(readFileSync(join(root, ".claude-plugin", "plugin.json"), "utf8"));
    return manifest.name === "factory" && existsSync(join(root, "factory", "decisions.yml"));
  } catch {
    return false;
  }
}

export function isInside(dir, path) {
  const d = resolve(dir);
  const p = resolve(path);
  return p === d || p.startsWith(`${d}/`);
}
