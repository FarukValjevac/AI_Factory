import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { guarded } from "./guarded.js";

/** A shell that starts a program that starts a program; the last one writes its id to `file` and never ends. */
const endless = (file: string) =>
  guarded("sh", ["-c", `sh -c 'echo $$ > "${file}"; while :; do sleep 0.1; done'; echo never`]);
const pidFile = () => join(mkdtempSync(join(tmpdir(), "guarded-")), "pid");
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function isGone(file: string): Promise<boolean> {
  const pid = Number(readFileSync(file, "utf8"));
  for (let i = 0; i < 40; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await wait(50);
  }
  process.kill(pid, "SIGKILL");
  return false;
}

describe("guarded", () => {
  it("leaves nothing running after a time limit", async () => {
    const file = pidFile();
    const r = spawnSync(...endless(file), { timeout: 1500, encoding: "utf8" });
    expect((r.error as NodeJS.ErrnoException).code).toBe("ETIMEDOUT");
    expect(await isGone(file)).toBe(true);
  });

  it.each(["SIGINT", "SIGHUP"] as const)("leaves nothing running after %s", async (signal) => {
    const file = pidFile();
    const p = spawn(...endless(file), { stdio: "ignore" });
    while (!existsSync(file) || !readFileSync(file, "utf8").trim()) await wait(20);
    p.kill(signal);
    expect(await isGone(file)).toBe(true);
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
