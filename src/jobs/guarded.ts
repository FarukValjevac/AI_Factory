// Runs a command so that nothing of it outlives its time limit. The limit of node:child_process stops only the program it
// started, usually a shell: the tests or servers below it would go on without a parent, often at full load.
// A small Node process in between starts the command as the leader of a process group of its own and, when it is
// stopped itself (time limit, Ctrl-C, closed terminal), ends the whole group.
const RUNNER = `
const { spawn } = require("node:child_process");
const [cmd, ...args] = process.argv.slice(1);
const child = spawn(cmd, args, { stdio: "inherit", detached: true });
const end = (code) => {
  try { process.kill(-child.pid, "SIGKILL"); } catch {}
  process.exit(code);
};
for (const [signal, n] of [["SIGTERM", 15], ["SIGINT", 2], ["SIGHUP", 1]]) process.on(signal, () => end(128 + n));
child.on("error", (e) => { console.error(e.message); process.exit(127); });
child.on("exit", (code, signal) => process.exit(code ?? 128 + (require("node:os").constants.signals[signal] ?? 0)));
`;

/** Program and arguments for `spawn` or `spawnSync` that run `cmd` in this way. */
export const guarded = (cmd: string, args: string[]): [string, string[]] => [
  process.execPath,
  ["-e", RUNNER, "--", cmd, ...args],
];
