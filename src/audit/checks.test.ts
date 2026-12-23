import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { auditCheck, outdatedCheck, runChecks, runCommand, type Runner } from "./checks.js";

function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "checks-test-"));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "ignore" });
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "init");
  return dir;
}

/** git for real; npm answers from a script table, so no install or network. */
function fakeNpm(results: Record<string, number>, calls: string[]): Runner {
  return (cmd, args, cwd, t) => {
    if (cmd !== "npm") return runCommand(cmd, args, cwd, t);
    calls.push(args.join(" "));
    return { status: results[args.join(" ")] ?? 0, stdout: "", stderr: "boom", ms: 5 };
  };
}

const KEY = "AKIA" + "ABCDEFGHIJKLMNOP";

describe("runChecks", () => {
  it("runs what the repository has, skips what it lacks, and finds keys and markers", () => {
    const dir = repo({
      "package.json": JSON.stringify({ scripts: { test: "x", lint: "y" }, devDependencies: { a: "1" } }),
      "README.md": "# Demo\n",
      "src/a.ts": `const k = "${KEY}"; // TODO remove\n`,
    });
    const calls: string[] = [];
    const r = runChecks(dir, { run: fakeNpm({ "run -s lint": 1 }, calls) });
    const by = Object.fromEntries(r.checks.map((c) => [c.id, c]));
    expect(calls).toEqual(["install --no-audit --no-fund", "run -s lint", "run -s test"]);
    expect(by.setup!.status).toBe("pass");
    expect(by.lint!.status).toBe("fail");
    expect(by.test!.status).toBe("pass");
    expect(by.build!.status).toBe("skipped");
    expect(by["deps-audit"]!.status).toBe("skipped");
    expect(by["ci-status"]!.status).toBe("skipped");
    expect(by.selfcheck!.status).toBe("skipped");
    expect(by.secrets!.status).toBe("fail");
    expect(by.secrets!.data).toMatchObject({ tree: ["src/a.ts:1"] });
    expect(JSON.stringify(r)).not.toContain(KEY);
    expect(by.readme!.status).toBe("fail");
    expect(by.licence!.status).toBe("fail");
    expect(by["ci-config"]!.status).toBe("fail");
    expect(by.todos!.detail).toMatch(/^1 /);
    expect(r.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it("skips every npm check outside an npm project", () => {
    const dir = repo({ "main.go": "package main\n", LICENSE: "MIT\n" });
    const r = runChecks(dir, { run: fakeNpm({}, []) });
    const npm = r.checks.filter((c) => ["setup", "build", "test", "deps-audit"].includes(c.id));
    expect(npm.map((c) => c.status)).toEqual(["skipped", "skipped", "skipped", "skipped"]);
    expect(r.checks.find((c) => c.id === "licence")!.status).toBe("pass");
    expect(r.checks.find((c) => c.id === "secrets")!.status).toBe("pass");
  });
});

describe("files for coding agents", () => {
  const check = (files: Record<string, string>) =>
    runChecks(repo(files)).checks.find((c) => c.id === "agent-context");
  const rule = "- Always run the linter before you open a pull request";

  it("reports a file that is too long and a rule that is said twice", () => {
    const r = check({ "AGENTS.md": `${rule}\n${"word ".repeat(1600)}`, "app/CLAUDE.md": `${rule}\n` });
    expect(r?.status).toBe("fail");
    expect(r?.detail).toMatch(/AGENTS\.md has 16\d\d words/);
    expect(r?.detail).toMatch(/said twice: "Always run the linter/);
  });

  it("passes short files, and does not read other documents", () => {
    expect(check({ "AGENTS.md": rule, "README.md": `${rule}\n${"word ".repeat(1600)}` })?.status).toBe(
      "pass",
    );
  });
});

describe("npm reports", () => {
  it("fails the audit only on high or critical findings", () => {
    const out = (v: object) => ({
      status: 1,
      stdout: JSON.stringify({ metadata: { vulnerabilities: v } }),
      stderr: "",
      ms: 1,
    });
    expect(auditCheck(out({ low: 3, moderate: 1 })).status).toBe("pass");
    expect(auditCheck(out({ high: 1 })).status).toBe("fail");
    expect(auditCheck({ status: 1, stdout: "", stderr: "offline", ms: 1 }).status).toBe("skipped");
  });

  it("counts packages a major version behind", () => {
    const stdout = JSON.stringify({
      a: { current: "1.2.0", latest: "2.0.0" },
      b: { current: "1.0.0", latest: "1.1.0" },
    });
    const r = outdatedCheck({ status: 1, stdout, stderr: "", ms: 1 });
    expect(r.detail).toBe("2 outdated, 1 a major version behind");
    expect(r.data).toEqual({ a: "1.2.0 → 2.0.0" });
  });
});
