import { spawn } from "node:child_process";

/** Commands that run long enough that a sleeping Mac would stall them. */
export const LONG_COMMANDS = new Set([
  "run-issue",
  "listen",
  "coach",
  "garden",
  "selfcheck",
  "acceptance",
  "run",
  "trial",
  "ablate",
]);

/**
 * caffeinate arguments that keep the machine awake (no idle or system sleep on power)
 * until the given process ends, or undefined when nothing should be started:
 * not macOS, not a long command, or FACTORY_ALLOW_SLEEP is set.
 */
export function keepAwakeArgs(
  command: string | undefined,
  pid: number,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string[] | undefined {
  if (platform !== "darwin" || !command || !LONG_COMMANDS.has(command) || env.FACTORY_ALLOW_SLEEP)
    return undefined;
  return ["-i", "-s", "-w", String(pid)];
}

/** Starts caffeinate for this process when keepAwakeArgs says so; it exits by itself when the process ends. */
export function keepAwake(command: string | undefined): void {
  const args = keepAwakeArgs(command, process.pid);
  if (!args) return;
  try {
    const child = spawn("caffeinate", args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // no caffeinate: the run still works, the machine may just sleep
  }
}
