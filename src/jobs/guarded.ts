// Runs a command so that nothing of it goes on in the background. A time limit of node:child_process stops only the program it
// started, usually a shell: the tests or servers below it would go on without a parent, often at full load.
// A small Node process in between starts the command as the leader of a process group of its own and, when the
// command ends or it is stopped itself (time limit, Ctrl-C, closed terminal), ends the whole group.
// What the group's programs started in groups of their own ends when they get the chance to: first SIGTERM, a little
// later SIGKILL. A runner inside a runner waits half as long, so that it is done first.
const RUNNER = `
const { spawn } = require("node:child_process");
const [cmd, ...args] = process.argv.slice(1);
const grace = Number(process.env.FACTORY_STOP_MS) || 2000;
let child, ending;
const send = (signal) => { try { return process.kill(-child.pid, signal); } catch { return false; } };
const end = (code) => {
  if (ending) return;
  ending = true;
  if (!child?.pid || !send("SIGTERM")) process.exit(code);
  setInterval(() => send(0) || process.exit(code), 20);
  setTimeout(() => { send("SIGKILL"); process.exit(code); }, grace);
};
const numbers = require("node:os").constants.signals;
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP", "SIGQUIT"]) process.on(signal, () => end(128 + numbers[signal]));
const env = { ...process.env, FACTORY_STOP_MS: String(grace / 2) };
child = spawn(cmd, args, { stdio: "inherit", detached: true, env });
child.on("error", (e) => { console.error(e.message); process.exit(127); });
child.on("exit", (code, signal) => end(code ?? 128 + (numbers[signal] ?? 0)));
`;

/** Program and arguments for `spawn` or `spawnSync` that run `cmd` in this way. */
export const guarded = (cmd: string, args: string[]): [string, string[]] => [
  process.execPath,
  ["-e", RUNNER, "--", cmd, ...args],
];
