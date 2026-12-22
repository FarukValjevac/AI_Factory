import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { currentPreview, type PreviewDeps, startPreview, stopPreview } from "./preview.js";

const cfg = { start: "npm start", url: "http://localhost:3000", stop: "docker compose down" };

function fakeDeps(stopStatus = 0) {
  const alive = new Set<number>();
  const calls: string[] = [];
  const deps: PreviewDeps = {
    launch: (command, cwd) => (calls.push(`launch ${command} in ${cwd}`), alive.add(7), 7),
    run: (command) => (calls.push(`run ${command}`), stopStatus),
    signal: (pid, sig) => (
      sig === "SIGTERM" && (calls.push(`kill ${pid}`), alive.delete(pid)),
      alive.has(pid) || sig !== 0
    ),
    now: () => new Date(0),
  };
  return { deps, calls, alive };
}

describe("preview", () => {
  it("starts once, then stops the process group and runs the stop command", () => {
    const home = mkdtempSync(join(tmpdir(), "preview-"));
    const { deps, calls } = fakeDeps();
    expect(startPreview("/repo", home, cfg, deps)).toMatchObject({ pid: 7, url: cfg.url });
    expect(currentPreview(home, deps)?.url).toBe(cfg.url);
    expect(() => startPreview("/repo", home, cfg, deps)).toThrow(/already runs at http:\/\/localhost:3000/);
    expect(stopPreview("/repo", home, cfg, deps)).toBe(true);
    expect(calls).toEqual(["launch npm start in /repo", "kill 7", "run docker compose down"]);
    expect(currentPreview(home, deps)).toBeUndefined();
    expect(stopPreview("/repo", home, cfg, deps)).toBe(false);
  });

  it("keeps the record when the stop command fails, so stopping can be retried", () => {
    const home = mkdtempSync(join(tmpdir(), "preview-"));
    const { deps } = fakeDeps(1);
    startPreview("/repo", home, cfg, deps);
    expect(() => stopPreview("/repo", home, cfg, deps)).toThrow(/stop command failed/);
    expect(stopPreview("/repo", home, { ...cfg, stop: undefined }, deps)).toBe(true);
  });
});
