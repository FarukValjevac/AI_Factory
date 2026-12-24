import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { enqueue } from "../queue/queue.js";
import { openState } from "../state/db.js";
import { shellQuote, sshBackend } from "./backend.js";
import { workOne } from "./worker.js";

// Stub ssh and rsync on PATH: each records its arguments; ssh answers `docker wait` with 0.
let dir: string;
const path = process.env.PATH;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ssh-"));
  mkdirSync(join(dir, "bin"));
  for (const tool of ["ssh", "rsync"]) {
    writeFileSync(
      join(dir, "bin", tool),
      [
        "#!/bin/sh",
        `printf '%s\\n' "${tool} $*" >> "${join(dir, "calls")}"`,
        `case "$*" in *"'docker' 'wait'"*) echo 0 ;; esac`,
        "exit 0",
      ].join("\n"),
    );
    chmodSync(join(dir, "bin", tool), 0o755);
  }
  process.env.PATH = `${join(dir, "bin")}:${path}`;
});
afterEach(() => {
  process.env.PATH = path;
});

const opts = { host: "factory@box", remoteDir: "/srv/jobs", envFile: "/etc/jobs/job.env" };

describe("SSH backend", () => {
  it("runs the job with docker on the server, secrets from its env file, folders copied there and back", () => {
    const db = openState(":memory:");
    const home = join(dir, "home");
    mkdirSync(join(home, "runs"), { recursive: true });
    mkdirSync(join(dir, "factory", ".claude", "hooks"), { recursive: true });
    enqueue(db, { project: "app", repo: "me/app", issue: 7 }, new Date());
    const r = workOne(db, sshBackend(opts), {
      worker: "w",
      homeOf: () => home,
      factoryRoot: join(dir, "factory"),
      guardsBase: join(dir, "guards"),
    });
    expect(r).toMatchObject({ status: "done", exitCode: 0 });
    const calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n");
    const run = calls.find((c) => c.includes("'docker' 'run'"))!;
    expect(run).toMatch(
      /^ssh -o BatchMode=yes factory@box 'docker' 'run' '--env-file' '\/etc\/jobs\/job.env' /,
    );
    expect(run).not.toMatch(/GH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN/);
    expect(run).toContain("'--env' 'FACTORY_GUARDS=/guards'");
    expect(run).toMatch(/source=\/srv\/jobs\/home-[0-9a-f]{8},target=\/home\/node\/factory-home'/);
    expect(run).toMatch(/source=\/srv\/jobs\/pinned-guards-[0-9a-f]{8},target=\/guards,readonly'/);
    expect(calls.filter((c) => c.startsWith("rsync")).map((c) => c.split(" ").slice(0, 3).join(" "))).toEqual(
      ["rsync -a --delete", "rsync -a --delete", "rsync -a --exclude=/state/running/", "rsync -a --delete"],
    );
    // Back come the results, but not the claims and waits of other jobs as they were before this one.
    const [all, own] = calls.filter((c) => c.startsWith("rsync")).slice(2);
    expect(all).toContain(" --exclude=/state/running/ --exclude=/state/waiting/ ");
    expect(own).toContain(
      " --delete --include=/state/ --include=/state/waiting/ --include=/state/waiting/7.json --exclude=* ",
    );
    expect(calls.some((c) => c.includes("'docker' 'rm' '--force' '--volumes' 'factory-job-1'"))).toBe(true);
    expect(calls.some((c) => /'rm' '-rf' '\/srv\/jobs\/pinned-guards-/.test(c))).toBe(true);
  });

  it("quotes for the remote shell and refuses hosts that look like options", () => {
    expect(shellQuote("it's; rm -rf /")).toBe(`'it'\\''s; rm -rf /'`);
    expect(() => sshBackend({ ...opts, host: "-oProxyCommand=x" })).toThrow(/not an SSH host/);
    expect(() => sshBackend({ ...opts, remoteDir: "jobs" })).toThrow(/absolute/);
  });
});
