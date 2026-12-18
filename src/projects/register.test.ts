import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addProject, jobStats, loadRegister, registerFile, setProject, type Project } from "./register.js";

const base: Project = { name: "sharexp", repo: "me/sharexp", status: "planned", started: "2026-12-18" };
const tmp = () => mkdtempSync(join(tmpdir(), "register-"));

describe("project register", () => {
  it("starts empty, adds a project and reads it back", () => {
    const file = join(tmp(), "projects.yml");
    expect(loadRegister(file)).toEqual([]);
    addProject(file, base);
    expect(loadRegister(file)).toEqual([base]);
    expect(readFileSync(file, "utf8")).toMatch(/^# Every project/);
  });

  it("rejects a bad status, a bad repo and duplicates", () => {
    const file = join(tmp(), "projects.yml");
    writeFileSync(file, "projects:\n  - { name: x, repo: a/x, status: shipped, started: 2026-01-01 }\n");
    expect(() => loadRegister(file)).toThrow(/status/);
    const ok = join(tmp(), "projects.yml");
    expect(() => addProject(ok, { ...base, repo: "no-slash" })).toThrow(/owner\/name/);
    addProject(ok, base);
    expect(() => addProject(ok, { ...base, name: "other" })).toThrow(/already registered/);
    expect(() => addProject(ok, { ...base, repo: "me/other" })).toThrow(/already registered/);
  });

  it("set changes status and milestone and keeps comments", () => {
    const file = join(tmp(), "projects.yml");
    addProject(file, base);
    writeFileSync(file, readFileSync(file, "utf8") + "# my note\n");
    const p = setProject(file, "sharexp", { status: "in_progress", milestone: "M1 groups" });
    expect(p).toMatchObject({ status: "in_progress", milestone: "M1 groups" });
    expect(readFileSync(file, "utf8")).toContain("# my note");
    expect(() => setProject(file, "sharexp", { status: "shipped" })).toThrow(/status must be/);
    expect(() => setProject(file, "nope", { status: "done" })).toThrow(/no project/);
  });

  it("reads jobs, cost and the last result from the project's ledger, relative to the register", () => {
    const dir = tmp();
    const project = join(dir, "sharexp");
    mkdirSync(join(project, ".factory", "runs"), { recursive: true });
    writeFileSync(
      join(project, ".factory", "runs", "ledger.jsonl"),
      '{"day":"2026-12-18","issue":1,"costUsd":1.5,"status":"done"}\n{"day":"2026-12-19","issue":2,"costUsd":2,"status":"paused"}\n',
    );
    const file = join(dir, "factory", "projects.yml");
    expect(jobStats(file, { ...base, path: "../sharexp" })).toEqual({
      jobs: 2,
      costUsd: 3.5,
      last: { day: "2026-12-19", issue: 2, status: "paused" },
    });
    expect(jobStats(file, { ...base, path: "../missing" })).toBeUndefined();
    expect(jobStats(file, base)).toBeUndefined();
  });

  it("uses FACTORY_REGISTER when set", () => {
    expect(registerFile("/r", {})).toBe(join("/r", "factory", "projects.yml"));
    expect(registerFile("/r", { FACTORY_REGISTER: "/x/projects.yml" })).toBe("/x/projects.yml");
  });
});
