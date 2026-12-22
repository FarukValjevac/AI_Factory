// Where a queued job runs: a container started through a worker backend. The local backend calls docker on this
// machine. Each job gets its own container and workspace volume; both are removed when the job ends, whatever
// happened. Secrets are passed by name (`-e NAME`): their values never appear on a command line.
import { spawnSync } from "node:child_process";

export interface Mount {
  /** Folder (or file) where the containers run. */
  source: string;
  target: string;
  readOnly?: boolean;
}

export interface JobSpec {
  /** Container name, also the base of the workspace volume's name. */
  name: string;
  image: string;
  /** NAME (value passed through from the worker's environment) or NAME=value (not for secrets). */
  env: string[];
  mounts: Mount[];
  command: string[];
}

export interface ExecResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export interface Backend {
  name: string;
  /** Runs `docker <args>` where the containers run. */
  docker: (args: string[]) => ExecResult;
  /** Makes a local folder available where the containers run; returns its path there. */
  share: (localDir: string) => string;
  /** Copies a shared folder back after the job (results, notes, ledger). */
  fetch: (localDir: string) => void;
}

/** Mounted at /work: the job's clone and everything it builds. */
export const workspaceVolume = (spec: JobSpec) => `${spec.name}-work`;

/** `docker run` arguments for a job: detached, non-root, no added privileges, labelled for cleanup. */
export function runArgs(spec: JobSpec): string[] {
  for (const m of spec.mounts)
    if (/[,=]/.test(m.source + m.target)) throw new Error(`mount path with "," or "=": ${m.source}`);
  return [
    "run",
    "--detach",
    "--name",
    spec.name,
    "--label",
    "ai-factory.job=1",
    "--security-opt",
    "no-new-privileges",
    "--cap-drop",
    "ALL",
    "--mount",
    `type=volume,source=${workspaceVolume(spec)},target=/work`,
    ...spec.mounts.flatMap((m) => [
      "--mount",
      `type=bind,source=${m.source},target=${m.target}${m.readOnly ? ",readonly" : ""}`,
    ]),
    ...spec.env.flatMap((e) => ["--env", e]),
    spec.image,
    ...spec.command,
  ];
}

export interface ContainerResult {
  exitCode: number;
  logs: string;
}

/** Starts the job, waits for it, keeps its logs, then removes its container and volume (also on failure). */
export function runInContainer(backend: Backend, spec: JobSpec): ContainerResult {
  const must = (args: string[]) => {
    const r = backend.docker(args);
    if (r.status !== 0) throw new Error(`docker ${args[0]} failed: ${r.stderr.trim()}`);
    return r.stdout;
  };
  try {
    must(runArgs(spec));
    const exitCode = Number(must(["wait", spec.name]).trim());
    const logs = backend.docker(["logs", spec.name]);
    return { exitCode: Number.isInteger(exitCode) ? exitCode : 1, logs: logs.stdout + logs.stderr };
  } finally {
    backend.docker(["rm", "--force", "--volumes", spec.name]);
    backend.docker(["volume", "rm", "--force", workspaceVolume(spec)]);
  }
}

const exec = (cmd: string, args: string[]): ExecResult => {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? (r.error?.message || "") };
};

/** Docker on this machine: folders are shared as they are. */
export function localBackend(): Backend {
  return { name: "local", docker: (args) => exec("docker", args), share: (d) => d, fetch: () => undefined };
}
