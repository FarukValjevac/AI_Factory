import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { factorySource, INIT_ITEMS, initProject } from "./init.js";

const source = resolve("factory");

describe("initProject", () => {
  it("gives an empty repo the policy files, templates and CLI, and ignores run state", () => {
    const target = mkdtempSync(join(tmpdir(), "init-"));
    const r = initProject(source, target);
    expect(r.copied).toEqual(INIT_ITEMS.map((i) => `factory/${i}`));
    expect(existsSync(join(target, "factory", "bin", "factory.mjs"))).toBe(true);
    expect(readFileSync(join(target, ".gitignore"), "utf8")).toContain(".factory/runs/");
  });

  it("never overwrites the project's own files and is safe to run twice", () => {
    const target = mkdtempSync(join(tmpdir(), "init-"));
    mkdirSync(join(target, "factory"));
    writeFileSync(join(target, "factory", "decisions.yml"), "# mine\n");
    writeFileSync(join(target, ".gitignore"), "node_modules\n.factory/runs/\n");
    const first = initProject(source, target);
    expect(first.kept).toEqual(["factory/decisions.yml"]);
    expect(readFileSync(join(target, "factory", "decisions.yml"), "utf8")).toBe("# mine\n");
    expect(first.gitignore).toEqual([".factory/state/"]);
    const second = initProject(source, target);
    expect(second.copied).toEqual([]);
    expect(second.gitignore).toEqual([]);
  });
});

describe("factorySource", () => {
  it("finds factory/ from the bundled CLI and from the dev script", () => {
    expect(factorySource(resolve("factory", "bin"))).toBe(resolve("factory"));
    expect(factorySource(resolve("scripts"))).toBe(resolve("factory"));
  });
});
