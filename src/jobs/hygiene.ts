// What a job leaves behind outside its pull request: compose projects of its helpers, and the main checkout's state.
import { spawnSync } from "node:child_process";
import { dirname, isAbsolute, relative, resolve } from "node:path";

/** One line of `docker compose ls -a --format json`. */
export interface ComposeProject {
  Name: string;
  Status?: string;
  /** Comma-separated absolute paths of the project's compose files. */
  ConfigFiles?: string;
}

/** Docker as the runner sees it. Injectable: tests run without docker. */
export interface DockerDeps {
  /** Every compose project, running or stopped; undefined when docker is absent or cannot be read. */
  list: () => ComposeProject[] | undefined;
  /** `docker compose -p <name> down -v`. */
  down: (name: string) => void;
}

/** The project checkout's git state after a job. */
export interface CheckoutState {
  branch: string;
  defaultBranch: string;
  /** `git status --porcelain` output. */
  porcelain: string;
}

/** Parses `docker compose ls --format json` (a JSON array); undefined when it is not one. */
export function parseComposeLs(stdout: string): ComposeProject[] | undefined {
  try {
    const v = JSON.parse(stdout) as unknown;
    return Array.isArray(v) ? (v as ComposeProject[]).filter((p) => typeof p?.Name === "string") : undefined;
  } catch {
    return undefined;
  }
}

/** The real docker. */
export const dockerCompose: DockerDeps = {
  list: () => {
    const r = spawnSync("docker", ["compose", "ls", "-a", "--format", "json"], {
      encoding: "utf8",
      timeout: 30_000,
    });
    return r.status === 0 ? parseComposeLs(r.stdout) : undefined;
  },
  down: (name) => {
    spawnSync("docker", ["compose", "-p", name, "down", "-v"], { stdio: "ignore", timeout: 180_000 });
  },
};

const inside = (dir: string, file: string) => {
  const r = relative(dir, file);
  return r !== "" && !r.startsWith("..") && !isAbsolute(r);
};

/**
 * Compose projects that appeared during the run and whose compose files sit inside one of the project's paths
 * (`roots`: the checkout, also as its real path) but not in the root itself: those of job helpers working in
 * worktrees (`.claude/worktrees/<name>`). The project's own stack and every other compose project stay.
 */
export function leftoverCompose(
  before: ComposeProject[],
  after: ComposeProject[],
  roots: string[],
): string[] {
  const known = new Set(before.map((p) => p.Name));
  const dirs = roots.map((r) => resolve(r));
  return after
    .filter((p) => !known.has(p.Name))
    .filter((p) => {
      const files = (p.ConfigFiles ?? "")
        .split(",")
        .map((f) => f.trim())
        .filter(Boolean)
        .map((f) => resolve(f));
      return (
        files.length > 0 &&
        files.every((f) => dirs.some((d) => inside(d, f))) &&
        !files.some((f) => dirs.includes(dirname(f)))
      );
    })
    .map((p) => p.Name);
}

/** Removes the leftover compose projects (containers, volumes, networks); returns their names. Never throws. */
export function cleanupCompose(
  docker: DockerDeps,
  before: ComposeProject[] | undefined,
  roots: string[],
): string[] {
  if (!before) return [];
  try {
    const after = docker.list();
    if (!after) return [];
    const removed: string[] = [];
    for (const name of leftoverCompose(before, after, roots)) {
      try {
        docker.down(name);
        removed.push(name);
      } catch {
        // One project that will not go down must not keep the others.
      }
    }
    return removed;
  } catch {
    return [];
  }
}

/** A short warning when the main checkout is not clean on the default branch; nothing is reset or deleted. */
export function checkoutWarning(s: CheckoutState | undefined): string | undefined {
  if (!s) return undefined;
  const changed = s.porcelain.split("\n").filter((l) => l.trim()).length;
  const problems = [
    ...(s.branch !== s.defaultBranch ? [`is on branch ${s.branch}, not ${s.defaultBranch}`] : []),
    ...(changed ? [`has ${changed} uncommitted or untracked file(s)`] : []),
  ];
  return problems.length
    ? `⚠️ The main checkout ${problems.join(" and ")}. Check it before the next job.`
    : undefined;
}
