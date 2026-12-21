import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stringify } from "yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applySolution, evalsRootFrom, loadTasks, prepareWorkdir, runChecks } from "./task.js";

let base: string;
let project: string;
let set: string;
const git = (...a: string[]) =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], {
    cwd: project,
    encoding: "utf8",
  }).trim();

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "local-set-"));
  project = join(base, "project");
  set = join(base, "set");
  mkdirSync(project);
  git("init", "-q", "-b", "main");
  writeFileSync(join(project, "add.mjs"), "export const add = (a, b) => a - b;\n");
  git("add", "-A");
  git("commit", "-qm", "base");
  writeFileSync(join(project, "add.mjs"), "export const add = (a, b) => a + b;\n");
  mkdirSync(join(project, "tests"));
  writeFileSync(
    join(project, "tests", "add.test.mjs"),
    'import { add } from "../add.mjs";\nif (add(2, 2) !== 4) { console.error("wrong"); process.exit(1); }\n',
  );
  git("add", "-A");
  git("commit", "-qm", "fix add");
  const dir = join(set, "tasks", "l01-add");
  mkdirSync(join(dir, "hidden", "tests"), { recursive: true });
  writeFileSync(
    join(dir, "hidden", "tests", "add.test.mjs"),
    readFileSync(join(project, "tests", "add.test.mjs")),
  );
  writeFileSync(
    join(dir, "task.yml"),
    stringify({
      id: "l01-add",
      category: "bug",
      title: "add subtracts",
      repo: { path: project, base: git("rev-parse", "HEAD^"), solution: git("rev-parse", "HEAD"), link: [] },
      prompt: "add(2, 2) should be 4",
      budget_usd: 1,
      hidden_files: ["tests/add.test.mjs"],
      checks: ["node tests/add.test.mjs"],
    }),
  );
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("local task sets from a project's history", () => {
  it("starts from the base commit, fails there, passes with the original change", () => {
    const [task] = loadTasks(set);
    if (!task) throw new Error("no task");
    const before = prepareWorkdir(set, task);
    expect(readFileSync(join(before, "add.mjs"), "utf8")).toContain("a - b");
    expect(runChecks(task, before).every((c) => c.ok)).toBe(false);
    const after = prepareWorkdir(set, task);
    applySolution(set, task, after);
    expect(runChecks(task, after).every((c) => c.ok)).toBe(true);
    for (const w of [before, after]) rmSync(w, { recursive: true, force: true });
  });

  it("refuses a project-history task kept inside a git repository", () => {
    expect(() => loadTasks(join(process.cwd(), "evals"))).not.toThrow();
    const inRepo = join(project, "evals");
    mkdirSync(join(inRepo, "tasks"), { recursive: true });
    execFileSync("cp", ["-R", join(set, "tasks", "l01-add"), join(inRepo, "tasks")]);
    expect(() => loadTasks(inRepo)).toThrow(/local set outside any repository/);
  });

  it("reads the set from FACTORY_EVALS", () => {
    expect(evalsRootFrom("/x", { FACTORY_EVALS: set })).toBe(set);
    expect(evalsRootFrom("/x", {})).toBe("/x/evals");
  });
});
