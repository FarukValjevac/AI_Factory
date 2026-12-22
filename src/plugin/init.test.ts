import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadActivation } from "../config/activation.js";
import {
  factorySource,
  INIT_ITEMS,
  initProject as init,
  setAgent,
  linkSkills,
  migrateOut,
  repoFromRemote,
  type RegisterTarget,
} from "./init.js";

const source = resolve("factory");
/** init with the home next to the target. */
const initProject = (src: string, target: string, reg?: RegisterTarget) =>
  init(src, target, `${target}-home`, reg);

/** Every file under dir, relative, sorted. */
const files = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => !lstatSync(join(dir, f)).isDirectory())
    .sort();

describe("initProject", () => {
  it("fills the home with the policy files and templates and writes nothing of the factory into the project", () => {
    const target = mkdtempSync(join(tmpdir(), "init-"));
    const r = initProject(source, target);
    expect(r.copied).toEqual(INIT_ITEMS);
    expect(existsSync(join(`${target}-home`, "decisions.yml"))).toBe(true);
    expect(existsSync(join(`${target}-home`, "templates", "spec.md"))).toBe(true);
    expect(files(target)).toEqual([".claude/skills", ".claude/skills/README.md", "skills/README.md"]);
    expect(readFileSync(join(target, "skills", "README.md"), "utf8")).not.toMatch(/factory|headless|job/i);
  });

  it("never overwrites the home's own files and is safe to run twice", () => {
    const target = mkdtempSync(join(tmpdir(), "init-"));
    mkdirSync(`${target}-home`);
    writeFileSync(join(`${target}-home`, "decisions.yml"), "# mine\n");
    const first = initProject(source, target);
    expect(first.kept).toEqual(["decisions.yml"]);
    expect(readFileSync(join(`${target}-home`, "decisions.yml"), "utf8")).toBe("# mine\n");
    const second = initProject(source, target);
    expect(second.copied).toEqual([]);
  });
});

describe("migrateOut", () => {
  const project = () => {
    const target = mkdtempSync(join(tmpdir(), "migrate-"));
    const put = (f: string, text: string) => {
      mkdirSync(join(target, f, ".."), { recursive: true });
      writeFileSync(join(target, f), text);
    };
    put("factory/activation.yml", "budgets: mine\n");
    put("factory/kickoff.md", "# Kickoff\n");
    put("factory/templates/spec.md", "spec\n");
    put("factory/bin/factory.mjs", "// cli\n");
    put(".factory/jobs/3-x/spec.md", "notes\n");
    put(".factory/runs/ledger.jsonl", "{}\n");
    put(
      "docs/decisions/0001-a.md",
      "# 0001: A\n\n- Event: `merge`\n- Decided by: owner (user 1), via telegram\n",
    );
    put("docs/decisions/0002-adr.md", "# Our own ADR\n");
    put(".gitignore", "node_modules\n.factory/runs/\n");
    put(".claude/settings.json", '{"enabledPlugins":{"factory@ai-factory":true}}');
    return target;
  };

  it("copies config, notes, runs and the decision log into the home and lists what to remove", () => {
    const target = project();
    const home = `${target}-home`;
    initProject(source, target); // the home already has the defaults: the project's own versions win
    const r = migrateOut(target, home);
    expect(r.conflicts).toEqual([]);
    expect(readFileSync(join(home, "activation.yml"), "utf8")).toBe("budgets: mine\n");
    expect(readFileSync(join(home, "kickoff.md"), "utf8")).toBe("# Kickoff\n");
    expect(readFileSync(join(home, "jobs", "3-x", "spec.md"), "utf8")).toBe("notes\n");
    expect(readFileSync(join(home, "runs", "ledger.jsonl"), "utf8")).toBe("{}\n");
    expect(existsSync(join(home, "decision-log", "0001-a.md"))).toBe(true);
    expect(existsSync(join(home, "decision-log", "0002-adr.md"))).toBe(false);
    expect(existsSync(join(home, "bin"))).toBe(false);
    expect(r.remove).toEqual(["factory/", ".factory/", "docs/decisions/0001-a.md"]);
    expect(r.edit.join("\n")).toMatch(/\.gitignore[\s\S]*settings\.json/);
    // The project is untouched: removing is the operator's git change.
    expect(existsSync(join(target, "factory", "activation.yml"))).toBe(true);
    expect(migrateOut(target, home).conflicts).toEqual([]); // safe to run twice
  });

  it("does not overwrite notes the home already holds with other content", () => {
    const target = project();
    const home = `${target}-home`;
    mkdirSync(join(home, "runs"), { recursive: true });
    writeFileSync(join(home, "runs", "ledger.jsonl"), "other\n");
    const r = migrateOut(target, home);
    expect(r.conflicts).toEqual([".factory/runs/ledger.jsonl (home has another runs/ledger.jsonl)"]);
    expect(r.remove).toEqual([]);
    expect(readFileSync(join(home, "runs", "ledger.jsonl"), "utf8")).toBe("other\n");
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
    expect(existsSync(join(`${target}-home`, "templates", "keep.txt"))).toBe(true);
    expect(existsSync(join(`${target}-home`, "templates", ".DS_Store"))).toBe(false);
  });
});

describe("factorySource", () => {
  it("finds factory/ from the bundled CLI and from the dev script", () => {
    expect(factorySource(resolve("factory", "bin"))).toBe(resolve("factory"));
    expect(factorySource(resolve("scripts"))).toBe(resolve("factory"));
  });
});

describe("registerTarget (via initProject)", () => {
  it("registers once, with a path relative to the register", () => {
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
    expect(initProject(source, target).register).toMatch(/no register file/);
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

describe("setAgent", () => {
  it("writes the detected agent once and keeps a setting that is already there", () => {
    const target = mkdtempSync(join(tmpdir(), "init-"));
    initProject(source, target);
    const home = `${target}-home`;
    expect(setAgent(home)).toMatch(/^not detected/);
    expect(setAgent(home, "codex")).toBe("set to codex");
    expect(loadActivation(home, "activation.yml").orchestrator).toEqual({ name: "codex" });
    expect(setAgent(home, "claude")).toBe("kept");
  });
});
