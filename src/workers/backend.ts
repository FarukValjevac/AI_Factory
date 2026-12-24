// Where a queued job runs: a container started through a worker backend. The local backend calls docker on this
// machine. Each job gets its own container and workspace volume; the worker removes both when the job ends, whatever
// happened. Secrets are passed by name (`-e NAME`): their values never appear on a command line.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { basename } from "node:path";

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
  /**
   * Copies a shared folder back after the job (results, notes, ledger), without the folders in `skip`. Files the job
   * deleted stay, except `mirror`: it is there afterwards only if the job left it.
   */
  fetch: (localDir: string, sync: { skip: string[]; mirror: string }) => void;
  /** Removes a shared folder where the containers run, when it is a copy. */
  unshare?: (localDir: string) => void;
}

/** Mounted at /work: the job's clone and everything it builds. */
export const workspaceVolume = (container: string) => `${container}-work`;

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
    `type=volume,source=${workspaceVolume(spec.name)},target=/work`,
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

function must(backend: Backend, args: string[]): string {
  const r = backend.docker(args);
  if (r.status !== 0) throw new Error(`docker ${args[0]} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

/** Starts the job's container; it goes on when this process ends. */
export const startContainer = (backend: Backend, spec: JobSpec): void => void must(backend, runArgs(spec));

/** Whether a container has run or runs still; throws when docker cannot be asked, e.g. without a network. */
export function hasStarted(backend: Backend, name: string): boolean {
  const state = must(backend, ["ps", "--all", "--filter", `name=^${name}$`, "--format", "{{.State}}"]).trim();
  return !["", "created", "removing"].includes(state);
}

/** Waits until the container has ended. It stays until `removeContainer`. */
export function waitForContainer(backend: Backend, name: string): ContainerResult {
  const exitCode = Number(must(backend, ["wait", name]).trim());
  const logs = backend.docker(["logs", name]);
  return { exitCode: Number.isInteger(exitCode) ? exitCode : 1, logs: logs.stdout + logs.stderr };
}

/** Removes the container and its volume, if they are there. */
export function removeContainer(backend: Backend, name: string): void {
  backend.docker(["rm", "--force", "--volumes", name]);
  backend.docker(["volume", "rm", "--force", workspaceVolume(name)]);
}

const exec = (cmd: string, args: string[]): ExecResult => {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? (r.error?.message || "") };
};

/** Docker on this machine: folders are shared as they are. */
export function localBackend(): Backend {
  return { name: "local", docker: (args) => exec("docker", args), share: (d) => d, fetch: () => undefined };
}

/** Quotes one word for the remote shell ssh hands the command to. */
export const shellQuote = (a: string) => `'${a.replace(/'/g, `'\\''`)}'`;

export interface SshOptions {
  /** user@host, or a Host alias from ~/.ssh/config. Key authentication only (BatchMode). */
  host: string;
  /** Absolute folder on the server for the shared copies (homes, guards). */
  remoteDir: string;
  /** Env file on the server with the job's secrets (mode 600); secrets never leave this machine's ssh command. */
  envFile: string;
}

/**
 * Docker on a server over SSH: `ssh host docker ...`. Folders are copied with rsync before the job and back after.
 * Secrets come from an env file on the server: `--env NAME` pass-throughs are dropped (they would read the remote
 * client's empty environment) and `--env-file` is added.
 */
export function sshBackend(o: SshOptions): Backend {
  if (!/^[\w.@-]+$/.test(o.host) || o.host.startsWith("-")) throw new Error(`not an SSH host: ${o.host}`);
  if (!o.remoteDir.startsWith("/") || !o.envFile.startsWith("/"))
    throw new Error("--remote-dir and --env-file must be absolute paths on the server");
  const ssh = ["-o", "BatchMode=yes"];
  const remote = (d: string) =>
    `${o.remoteDir}/${basename(d)}-${createHash("sha256").update(d).digest("hex").slice(0, 8)}`;
  const run = (words: string[]) => exec("ssh", [...ssh, o.host, words.map(shellQuote).join(" ")]);
  const rsync = (from: string, to: string, ...options: string[]) => {
    const r = exec("rsync", ["-a", ...options, "-e", `ssh ${ssh.join(" ")}`, from, to]);
    if (r.status !== 0) throw new Error(`rsync ${from} ${to} failed: ${r.stderr.trim()}`);
  };
  return {
    name: `ssh:${o.host}`,
    docker: (args) => {
      if (args[0] !== "run") return run(["docker", ...args]);
      const kept: string[] = [];
      for (let i = 1; i < args.length; i++) {
        if (args[i] === "--env" && !args[i + 1]?.includes("=")) i++;
        else kept.push(args[i]!);
      }
      return run(["docker", "run", "--env-file", o.envFile, ...kept]);
    },
    share: (d) => {
      const r = run(["mkdir", "-p", remote(d)]);
      if (r.status !== 0) throw new Error(`ssh ${o.host} mkdir failed: ${r.stderr.trim()}`);
      rsync(`${d}/`, `${o.host}:${remote(d)}/`, "--delete");
      return remote(d);
    },
    fetch: (d, { skip, mirror }) => {
      const from = `${o.host}:${remote(d)}/`;
      rsync(from, `${d}/`, ...skip.map((f) => `--exclude=/${f}/`));
      // rsync never deletes what is excluded, so here --delete can only remove the one file.
      const parents = mirror.split("/").map((_, i, all) => all.slice(0, i).join("/"));
      const only = [...parents.slice(1).map((p) => `/${p}/`), `/${mirror}`];
      rsync(from, `${d}/`, "--delete", ...only.map((f) => `--include=${f}`), "--exclude=*");
    },
    unshare: (d) => void run(["rm", "-rf", remote(d)]),
  };
}
