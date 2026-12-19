import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { factorySource, INIT_ITEMS, initProject, linkSkills, repoFromRemote } from "./init.js";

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

describe("OS junk", () => {
  it("is never copied", () => {
    const src = mkdtempSync(join(tmpdir(), "init-src-"));
    for (const item of INIT_ITEMS) {
      mkdirSync(join(src, item), { recursive: true });
      writeFileSync(join(src, item, "keep.txt"), "x");
      writeFileSync(join(src, item, ".DS_Store"), "junk");
    }
    const target = mkdtempSync(join(tmpdir(), "init-"));
    initProject(src, target);
    expect(existsSync(join(target, "factory", "templates", "keep.txt"))).toBe(true);
    expect(existsSync(join(target, "factory", "templates", ".DS_Store"))).toBe(false);
  });
});

describe("factorySource", () => {
  it("finds factory/ from the bundled CLI and from the dev script", () => {
    expect(factorySource(resolve("factory", "bin"))).toBe(resolve("factory"));
    expect(factorySource(resolve("scripts"))).toBe(resolve("factory"));
  });
});

describe("registerTarget (via initProject)", () => {
  it("registers once when FACTORY_REGISTER is set, with a path relative to the register", () => {
    const dir = mkdtempSync(join(tmpdir(), "init-reg-"));
    const target = join(dir, "app");
    mkdirSync(target);
    const file = join(dir, "factory", "projects.yml");
    mkdirSync(join(dir, "factory"));
    const reg = { file, repo: "me/app", today: "2026-12-18" };
    expect(initProject(source, target, reg).register).toMatch(/^registered as app/);
    expect(readFileSync(file, "utf8")).toContain("path: ../app");
    expect(initProject(source, target, reg).register).toBe("already registered as app");
  });

  it("says how to register when it cannot", () => {
    const target = mkdtempSync(join(tmpdir(), "init-"));
    expect(initProject(source, target).register).toMatch(/FACTORY_REGISTER/);
    expect(initProject(source, target, { file: "/x.yml", today: "2026-12-18" }).register).toMatch(
      /no GitHub remote/,
    );
  });
});

describe("repoFromRemote", () => {
  it("reads owner/name from https and ssh GitHub remotes", () => {
    expect(repoFromRemote("https://github.com/me/app.git\n")).toBe("me/app");
    expect(repoFromRemote("git@github.com:me/my.app.git")).toBe("me/my.app");
    expect(repoFromRemote("https://github.com/me/app")).toBe("me/app");
    expect(repoFromRemote("https://gitlab.com/me/app.git")).toBeUndefined();
  });
});

describe("linkSkills", () => {
  it("creates skills/ and links .claude/skills to it, once", () => {
    const target = mkdtempSync(join(tmpdir(), "init-skills-"));
    expect(linkSkills(target)).toMatch(/^linked/);
    expect(lstatSync(join(target, ".claude", "skills")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(target, ".claude", "skills"))).toBe("../skills");
    expect(existsSync(join(target, "skills", "README.md"))).toBe(true);
    writeFileSync(join(target, "skills", "README.md"), "mine\n");
    expect(linkSkills(target)).toMatch(/^kept/);
    expect(readFileSync(join(target, "skills", "README.md"), "utf8")).toBe("mine\n");
  });

  it("leaves a real .claude/skills folder alone and says how to link it", () => {
    const target = mkdtempSync(join(tmpdir(), "init-skills-"));
    mkdirSync(join(target, ".claude", "skills"), { recursive: true });
    expect(linkSkills(target)).toMatch(/^not linked: .*ln -s \.\.\/skills \.claude\/skills/);
    expect(existsSync(join(target, "skills"))).toBe(false);
  });
});
