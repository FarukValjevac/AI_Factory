import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Job {
  name?: string;
  if?: string;
  needs?: string[];
  uses?: string;
  "runs-on"?: string;
  steps?: { run?: string; env?: Record<string, string> }[];
}
const jobs = (file: string) =>
  (parse(readFileSync(`.github/workflows/${file}`, "utf8")) as { jobs: Record<string, Job> }).jobs;

/** Runs the script of the "report" job with a `gh` that finds the release pull request; returns the reported state. */
function reported(gates: string, install: string): string | undefined {
  const step = jobs("ci.yml").report?.steps?.[0];
  expect(step?.env).toMatchObject({
    RESULT: "${{ needs.gates.result }}",
    INSTALL: "${{ needs.install.result }}",
  });
  const dir = mkdtempSync(join(tmpdir(), "release-gate-"));
  const log = join(dir, "log");
  writeFileSync(log, "");
  writeFileSync(
    join(dir, "gh"),
    `#!/bin/sh\ncase "$*" in *--silent*) echo "$*" >> "${log}";; *) echo 7;; esac\n`,
  );
  chmodSync(join(dir, "gh"), 0o755);
  execFileSync("bash", ["-e", "-c", step?.run ?? "exit 1"], {
    env: {
      PATH: `${dir}:${process.env.PATH ?? ""}`,
      RESULT: gates,
      INSTALL: install,
      GITHUB_REPOSITORY: "o/r",
      GITHUB_SHA: "abc",
      GITHUB_REF_NAME: "release-please--x",
      GITHUB_SERVER_URL: "https://example.test",
      GITHUB_RUN_ID: "1",
    },
  });
  const sent = readFileSync(log, "utf8");
  expect(sent).toContain("context=Quality gates");
  return /state=(\w+)/.exec(sent)?.[1];
}

describe("the Mac check before a release", () => {
  it("does not hold up pull requests, but runs when ci.yml calls it for the release", () => {
    const mac = jobs("install.yml").macos;
    expect(mac?.["runs-on"]).toMatch(/^macos/);
    expect(mac?.if).toBe("github.event_name != 'pull_request'");
    const ci = jobs("ci.yml");
    expect(ci.install?.uses).toBe("./.github/workflows/install.yml");
    expect(ci.report?.needs).toEqual(["gates", "install"]);
  });

  it.each([
    ["success", "success", "success"],
    ["success", "failure", "failure"],
    ["success", "cancelled", "failure"],
    ["success", "skipped", "failure"],
    ["failure", "success", "failure"],
  ])("gates %s, install %s: the release pull request gets %s", (gates, install, state) => {
    expect(reported(gates, install)).toBe(state);
  });

  it("no other check on the release pull request carries the required name", () => {
    expect(jobs("ci.yml").gates?.name).toBe(
      "${{ startsWith(github.head_ref || github.ref_name, 'release-please--') && 'Gates' || 'Quality gates' }}",
    );
  });
});
