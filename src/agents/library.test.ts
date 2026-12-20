import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addAgent,
  agentsArg,
  coreAgents,
  findAgent,
  listLibrary,
  logAgentUse,
  parseAgent,
  projectAgents,
  searchLibrary,
} from "./library.js";

const agent = (name: string, description: string, extra = "") =>
  `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\nYou do one thing well and report it in a few lines.\n`;

let base: string;
let dirs: { repo: string; home: string };
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "library-"));
  dirs = { repo: join(base, "repo"), home: join(base, "home") };
  mkdirSync(dirs.repo);
  writeFileSync(
    join(dirs.repo, "security.md"),
    agent(
      "security",
      "Reviews a diff for vulnerabilities in auth, input and secrets.",
      "model: opus\ntools: Read, Grep\ntrial: kept\n",
    ),
  );
  writeFileSync(join(dirs.repo, "README.md"), "# not an agent\n");
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("agent library", () => {
  it("lists both folders, repo agents first by name, and finds one", () => {
    addAgent(
      dirs,
      {
        name: "db-migrations",
        description: "Writes safe database migrations with a rollback.",
        prompt: "You write migrations that can be rolled back, and test them.",
      },
      "2026-12-20",
    );
    expect(listLibrary(dirs).map((a) => [a.name, a.source])).toEqual([
      ["db-migrations", "home"],
      ["security", "repo"],
    ]);
    expect(findAgent(dirs, "security")).toMatchObject({
      model: "opus",
      tools: ["Read", "Grep"],
      trial: "kept",
    });
  });

  it("searches name and description", () => {
    expect(searchLibrary(dirs, ["vulnerab"]).map((a) => a.name)).toEqual(["security"]);
    expect(searchLibrary(dirs, ["vulnerab", "css"])).toEqual([]);
  });

  it("never overwrites: an existing name in either folder is refused", () => {
    const add = (name: string) =>
      addAgent(
        dirs,
        {
          name,
          description: "Does something useful for the jobs.",
          prompt: "You do it carefully and report it briefly.",
        },
        "2026-12-20",
      );
    expect(() => add("security")).toThrow(/already in the library/);
    const file = add("helper");
    expect(readFileSync(file, "utf8")).toContain("added: 2026-12-20");
    expect(() => add("helper")).toThrow(/already in the library/);
    expect(() => add("Bad Name")).toThrow(/lowercase/);
  });

  it("refuses agents without instructions or frontmatter", () => {
    expect(() => parseAgent("no frontmatter", "home", "x.md")).toThrow(/frontmatter/);
    expect(() =>
      parseAgent("---\nname: ab\ndescription: long enough description here\n---\nshort", "home", "x.md"),
    ).toThrow(/instructions/);
  });

  it("builds the --agents object, the project's level overriding the model", () => {
    const sec = findAgent(dirs, "security");
    expect(agentsArg(sec ? [sec] : [], { security: "sonnet" })).toEqual({
      security: {
        description: "Reviews a diff for vulnerabilities in auth, input and secrets.",
        prompt: "You do one thing well and report it in a few lines.",
        tools: ["Read", "Grep"],
        model: "sonnet",
      },
    });
  });
});

describe("project agents", () => {
  const levels = { L1: { model: "haiku" }, L2: { model: "sonnet" }, L3: { model: "opus" } };
  it("loads only the library agents a project's activation names, at its level", () => {
    const r = projectAgents(
      { lead: "L3", implementer: "L2", security: "L2" },
      levels,
      ["lead", "implementer"],
      dirs,
    );
    expect(r.agents.map((a) => a.name)).toEqual(["security"]);
    expect(r.models).toEqual({ security: "sonnet" });
    expect(r.unknown).toEqual([]);
  });
  it("reports roles found nowhere", () => {
    expect(projectAgents({ lead: "L3", ghost: "L1", Explore: "L1" }, levels, ["lead"], dirs).unknown).toEqual(
      ["ghost"],
    );
  });
  it("reads the core agents from the plugin manifest", () => {
    expect(coreAgents(process.cwd())).toEqual(
      expect.arrayContaining(["lead", "implementer", "reviewer", "clerk"]),
    );
  });
  it("logs which library agents a job loaded, nothing when none", () => {
    logAgentUse(dirs, { day: "d", project: "p", issue: 1, agents: [] });
    logAgentUse(dirs, { day: "d", project: "p", issue: 2, agents: ["security"] });
    expect(readFileSync(join(dirs.home, "usage.jsonl"), "utf8").trim().split("\n")).toHaveLength(1);
  });
});
