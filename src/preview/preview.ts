// A local preview of a project's built app: the start command from the home's activation.yml runs detached in the
// project checkout; stopping kills its process group and runs the stop command. State lives in the factory home.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { home as homePaths } from "../projects/home.js";

export interface PreviewConfig {
  start: string;
  url: string;
  stop?: string;
}

export interface PreviewState {
  pid: number;
  url: string;
  startedAt: string;
  log: string;
}

export interface PreviewDeps {
  /** Starts `sh -c <command>` detached in `cwd`, output to `log`; returns its pid. */
  launch: (command: string, cwd: string, log: string) => number;
  /** Runs `sh -c <command>` in `cwd` and waits; returns the exit code. */
  run: (command: string, cwd: string) => number | null;
  /** Signals a process group; false when it no longer exists. */
  signal: (pid: number, sig: NodeJS.Signals | 0) => boolean;
  now: () => Date;
}

export const defaultPreviewDeps: PreviewDeps = {
  launch: (command, cwd, log) => {
    const fd = openSync(log, "a");
    const child = spawn("sh", ["-c", command], { cwd, detached: true, stdio: ["ignore", fd, fd] });
    child.unref();
    return child.pid!;
  },
  run: (command, cwd) => spawnSync("sh", ["-c", command], { cwd, stdio: "inherit" }).status,
  signal: (pid, sig) => {
    try {
      process.kill(-pid, sig); // the whole group: the start command's children too
      return true;
    } catch {
      return false;
    }
  },
  now: () => new Date(),
};

const stateFile = (home: string) => join(homePaths.runs(home), "preview.json");

/** The running preview of a project, if its process group is still alive. */
export function currentPreview(home: string, deps: Pick<PreviewDeps, "signal"> = defaultPreviewDeps) {
  const f = stateFile(home);
  if (!existsSync(f)) return undefined;
  const state = JSON.parse(readFileSync(f, "utf8")) as PreviewState;
  return deps.signal(state.pid, 0) ? state : undefined;
}

export function startPreview(
  root: string,
  home: string,
  cfg: PreviewConfig,
  deps = defaultPreviewDeps,
): PreviewState {
  const running = currentPreview(home, deps);
  if (running) throw new Error(`a preview already runs at ${running.url} (stop it with: preview --stop)`);
  mkdirSync(homePaths.runs(home), { recursive: true });
  const log = join(homePaths.runs(home), "preview.log");
  const state = {
    pid: deps.launch(cfg.start, root, log),
    url: cfg.url,
    startedAt: deps.now().toISOString(),
    log,
  };
  writeFileSync(stateFile(home), JSON.stringify(state) + "\n");
  return state;
}

/** Stops the preview and runs the stop command. False when no preview was recorded. */
export function stopPreview(
  root: string,
  home: string,
  cfg: PreviewConfig,
  deps = defaultPreviewDeps,
): boolean {
  const f = stateFile(home);
  if (!existsSync(f)) return false;
  const state = JSON.parse(readFileSync(f, "utf8")) as PreviewState;
  deps.signal(state.pid, "SIGTERM");
  if (cfg.stop && deps.run(cfg.stop, root) !== 0)
    throw new Error(`the preview's stop command failed: ${cfg.stop}`);
  rmSync(f);
  return true;
}
