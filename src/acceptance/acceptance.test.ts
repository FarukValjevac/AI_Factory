import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AcceptanceSchema,
  changedFiles,
  globToRegExp,
  loadAcceptance,
  runAcceptance,
  selectScenarios,
  type Acceptance,
} from "./acceptance.js";

let root: string;
let holdout: string;
const git = (...a: string[]) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8" });
const commit = (m: string) => git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qam", m);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "acc-project-"));
  holdout = mkdtempSync(join(tmpdir(), "acc-holdout-"));
  mkdirSync(join(root, "src", "settle"), { recursive: true });
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "src", "settle", "total.mjs"), "export const total = (a, b) => a - b;\n");
  writeFileSync(join(root, "docs", "notes.md"), "notes\n");
  git("init", "-q", "-b", "main");
  git("add", ".");
  commit("init");
  git("switch", "-q", "-c", "job");
  // Hidden scenarios: total must be what is owed; a second one about docs that a code change does not touch.
  writeFileSync(
    join(holdout, "owed.test.mjs"),
    'import { total } from "../src/settle/total.mjs";\nif (total(5, 3) !== 2) { console.error("SECRET-ASSERTION"); process.exit(1); }\n',
  );
  writeFileSync(join(holdout, "docs.test.mjs"), "process.exit(0);\n");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(holdout, { recursive: true, force: true });
});

const cfg = (): Acceptance =>
  AcceptanceSchema.parse({
    scenarios: [
      {
        id: "owed",
        why: "a transfer equals what is owed",
        touches: ["src/settle/**"],
        files: { "owed.test.mjs": "holdout/owed.test.mjs" },
        command: "node holdout/owed.test.mjs",
        timeout_seconds: 30,
      },
      {
        id: "docs",
        why: "docs stay readable",
        touches: ["docs/*.md"],
        files: { "docs.test.mjs": "holdout/docs.test.mjs" },
        command: "node holdout/docs.test.mjs",
        timeout_seconds: 30,
      },
    ],
  });

describe("globs", () => {
  it("matches ** across folders and * within one", () => {
    expect(globToRegExp("src/**").test("src/a/b.ts")).toBe(true);
    expect(globToRegExp("src/**/*.ts").test("src/b.ts")).toBe(true);
    expect(globToRegExp("docs/*.md").test("docs/a/b.md")).toBe(false);
    expect(globToRegExp("src/a.ts").test("src/aXts")).toBe(false);
  });
});

describe("hidden acceptance", () => {
  it("runs only the scenarios the change touches and passes a correct change", () => {
    writeFileSync(
      join(root, "src", "settle", "total.mjs"),
      "export const total = (a, b) => a - b; // checked\n",
    );
    commit("job: touch settle");
    const changed = changedFiles(root, "main", "HEAD");
    expect(changed).toEqual(["src/settle/total.mjs"]);
    const r = runAcceptance(root, holdout, cfg(), { ref: "HEAD", changed });
    expect(r.status).toBe("pass");
    expect(r.ran.map((s) => s.id)).toEqual(["owed"]);
    expect(r.skipped).toEqual(["docs"]);
  });

  it("fails a wrong change, without the scenario's text in the verdict; the evidence keeps the output", () => {
    writeFileSync(join(root, "src", "settle", "total.mjs"), "export const total = (a, b) => b - a;\n");
    commit("job: wrong sign");
    const r = runAcceptance(root, holdout, cfg(), {
      ref: "HEAD",
      changed: changedFiles(root, "main", "HEAD"),
    });
    expect(r.status).toBe("fail");
    expect(JSON.stringify({ ...r, evidence: undefined })).not.toContain("SECRET-ASSERTION");
    expect(readFileSync(join(r.evidence as string, "owed.log"), "utf8")).toContain("SECRET-ASSERTION");
    expect(existsSync(join(r.evidence as string, "verdict.json"))).toBe(true);
  });

  it("is none when no scenario touches the change, and --all runs every one", () => {
    expect(runAcceptance(root, holdout, cfg(), { ref: "HEAD", changed: ["README.md"] }).status).toBe("none");
    expect(runAcceptance(root, holdout, cfg(), { ref: "HEAD", changed: [], all: true }).ran).toHaveLength(2);
  });

  it("never changes the project checkout", () => {
    writeFileSync(join(root, "docs", "notes.md"), "uncommitted\n");
    runAcceptance(root, holdout, cfg(), { ref: "HEAD", changed: [], all: true });
    expect(existsSync(join(root, "holdout"))).toBe(false);
    expect(readFileSync(join(root, "docs", "notes.md"), "utf8")).toBe("uncommitted\n");
    expect(git("status", "--porcelain").trim()).toBe("M docs/notes.md");
  });

  it("refuses a scenario file that would replace a project file, and a missing holdout file", () => {
    const c = cfg();
    (c.scenarios[0] as { files: Record<string, string> }).files = { "owed.test.mjs": "src/settle/total.mjs" };
    expect(() => runAcceptance(root, holdout, c, { ref: "HEAD", changed: [], all: true })).toThrow(
      /already exists/,
    );
    rmSync(join(holdout, "docs.test.mjs"));
    expect(() => runAcceptance(root, holdout, cfg(), { ref: "HEAD", changed: [], all: true })).toThrow(
      /not found/,
    );
  });

  it("validates refs and the config", () => {
    expect(() => changedFiles(root, "main", "--output=/tmp/x")).toThrow(/Not a git ref/);
    expect(() => runAcceptance(root, holdout, cfg(), { ref: "-x", changed: [] })).toThrow(/Not a git ref/);
    expect(() => AcceptanceSchema.parse({ scenarios: [cfg().scenarios[0], cfg().scenarios[0]] })).toThrow(
      /duplicate/,
    );
    expect(() =>
      AcceptanceSchema.parse({ scenarios: [{ ...cfg().scenarios[0], files: { "../x": "a" } }] }),
    ).toThrow();
    expect(() => loadAcceptance(holdout)).toThrow(/No .*scenarios.yml/);
  });

  it("selects by any matching glob", () => {
    expect(selectScenarios(cfg().scenarios, ["docs/a.md", "src/settle/x.ts"]).map((s) => s.id)).toEqual([
      "owed",
      "docs",
    ]);
  });
});
