import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  factoryHome,
  homesBase,
  isInside,
  projectName,
  projectRoot,
  readRegisterEntries,
  storageProblem,
} from "./home.js";
// The hooks' copy of the same logic (plain JS).
import * as hooks from "../../.claude/hooks/lib/home.mjs";

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "home-")));

function repo(dir: string, remote?: string): string {
  mkdirSync(dir, { recursive: true });
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
  if (remote) git("remote", "add", "origin", remote);
  return dir;
}

describe("storageProblem", () => {
  it("stops a cloud session whose home is outside the project's storage", () => {
    const storage = tmp();
    const { stop } = storageProblem("/root/homes/app", true, storage);
    expect(stop).toContain(`Set FACTORY_HOMES=${join(storage, "factory", "projects")}`);
    expect(storageProblem(join(storage, "factory", "projects", "app"), true, storage)).toEqual({});
    const link = join(tmp(), "homes");
    symlinkSync(storage, link);
    expect(storageProblem(join(link, "new", "app"), true, storage)).toEqual({});
  });

  it("only warns without any storage, and says nothing on a computer", () => {
    expect(storageProblem("/root/homes/app", true, "/nowhere/files")).toEqual({
      warn: expect.stringMatching(/no lasting storage/) as string,
    });
    expect(storageProblem("/root/homes/app", false, tmp())).toEqual({});
  });
});

describe("factory home", () => {
  const base = { FACTORY_HOMES: "/homes" };

  it("is FACTORY_HOME when set, else <homes>/<name>, never inside the project", () => {
    const dir = tmp();
    const app = repo(join(dir, "app"), "git@github.com:me/my-app.git");
    expect(factoryHome(app, undefined, { FACTORY_HOME: "/x/h" })).toBe("/x/h");
    expect(factoryHome(app, undefined, base)).toBe("/homes/my-app");
    expect(homesBase({})).toMatch(/\.local\/share\/ai-factory\/projects$/);
    expect(isInside(app, factoryHome(app, undefined, {}))).toBe(false);
  });

  it("names the project from the register (by path, then repo), else the remote, else the folder", () => {
    const dir = tmp();
    const app = repo(join(dir, "app"), "https://github.com/me/app.git");
    const other = repo(join(dir, "other"));
    const reg = join(dir, "factory", "projects.yml");
    mkdirSync(join(dir, "factory"));
    writeFileSync(
      reg,
      "# header\nprojects:\n  - name: shop\n    repo: me/app\n    path: ../app\n    status: planned\n  - name: x\n    repo: me/x\n",
    );
    expect(readRegisterEntries(reg)).toEqual([
      { name: "shop", repo: "me/app", path: "../app" },
      { name: "x", repo: "me/x", path: undefined },
    ]);
    expect(projectName(app, reg)).toBe("shop");
    expect(projectName(app)).toBe("app");
    expect(projectName(other, reg)).toBe("other");
  });

  it("resolves a worktree and a subfolder to the main checkout", () => {
    const dir = tmp();
    const app = repo(join(dir, "app"));
    mkdirSync(join(app, "src"));
    execFileSync("git", ["-C", app, "worktree", "add", "-q", join(dir, "wt"), "-b", "t"]);
    expect(projectRoot(join(app, "src"))).toBe(app);
    expect(projectRoot(join(dir, "wt"))).toBe(app);
    expect(projectRoot(join(dir, "nogit"))).toBe(resolve(dir, "nogit"));
  });

  it("gives the hooks the same answer", () => {
    const dir = tmp();
    const app = repo(join(dir, "app"), "https://github.com/me/app.git");
    const reg = join(dir, "projects.yml");
    writeFileSync(reg, "projects:\n  - name: shop\n    repo: ME/app\n");
    for (const env of [base, { FACTORY_HOME: "/h" }, {}])
      expect(hooks.factoryHome(app, reg, env)).toBe(factoryHome(app, reg, env));
    expect(hooks.projectRoot(app)).toBe(projectRoot(app));
    expect(hooks.isFactoryRepo(process.cwd())).toBe(true);
    expect(hooks.isFactoryRepo(app)).toBe(false);
  });
});
