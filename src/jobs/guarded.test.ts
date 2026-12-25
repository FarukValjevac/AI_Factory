import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../audit/checks.js";
import { runShell } from "../selfcheck/selfcheck.js";
import { runCheck } from "./gate.js";
import { guarded } from "./guarded.js";

/** A shell command that starts a program that writes its id to `file` and never ends. */
const loop = (file: string) => `sh -c 'echo $$ > "${file}"; while :; do sleep 0.1; done'`;
const endless = (file: string) => guarded("sh", ["-c", `${loop(file)}; echo never`]);
const pidFile = () => join(mkdtempSync(join(tmpdir(), "guarded-")), "pid");
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Whether the program ends within 10 seconds. One that stays is killed, so a failing test leaves nothing behind. */
async function isGone(file: string): Promise<boolean> {
  const pid = Number(readFileSync(file, "utf8"));
  for (let i = 0; i < 200; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await wait(50);
  }
  try {
    process.kill(pid, "SIGKILL");
    return false;
  } catch {
    return true; // It ended between the last look and this kill.
  }
}

describe("guarded", { timeout: 15_000 }, () => {
  it("leaves nothing running after a time limit", async () => {
    const file = pidFile();
    const r = spawnSync(...endless(file), { timeout: 1500, encoding: "utf8" });
    expect((r.error as NodeJS.ErrnoException).code).toBe("ETIMEDOUT");
    expect(await isGone(file)).toBe(true);
  });

  it.each(["SIGINT", "SIGHUP", "SIGQUIT"] as const)("leaves nothing running after %s", async (signal) => {
    const file = pidFile();
    const p = spawn(...endless(file), { stdio: "ignore" });
    while (!existsSync(file) || !readFileSync(file, "utf8").trim()) await wait(20);
    p.kill(signal);
    expect(await isGone(file)).toBe(true);
  });

  it("ends a runner inside a runner, too", async () => {
    const file = pidFile();
    const [cmd, args] = endless(file);
    spawnSync(...guarded(cmd, args), { timeout: 1500 });
    expect(await isGone(file)).toBe(true);
  });

  it("does not wait for what a finished command left in the background, and ends it", async () => {
    const file = pidFile();
    const r = spawnSync(...guarded("sh", ["-c", `${loop(file)} & sleep 0.5; echo ok`]), {
      timeout: 10_000,
      encoding: "utf8",
    });
    expect([r.error, r.status, r.stdout]).toEqual([undefined, 0, "ok\n"]);
    expect(await isGone(file)).toBe(true);
  });

  it("is used by the self-check, the gate and the audit", { timeout: 30_000 }, async () => {
    const files = [pidFile(), pidFile(), pidFile()] as const;
    const dir = tmpdir();
    expect(runShell(dir, loop(files[0]), 1000)).toMatchObject({ exitCode: null, timedOut: true });
    expect((await runCheck(loop(files[1]), dir, 1000)).ok).toBe(false);
    expect(runCommand("sh", ["-c", loop(files[2])], dir, 1000).status).toBe(null);
    for (const file of files) expect(await isGone(file)).toBe(true);
  });

  it("passes on output, input and exit code", () => {
    const r = spawnSync(...guarded("sh", ["-c", "cat; echo err >&2; exit 3"]), {
      input: "in",
      encoding: "utf8",
    });
    expect([r.status, r.stdout, r.stderr]).toEqual([3, "in", "err\n"]);
    expect(spawnSync(...guarded("sh", ["-c", "kill -9 $$"])).status).toBe(137);
    expect(spawnSync(...guarded("no-such-program", ["-x"])).status).toBe(127);
  });
});
