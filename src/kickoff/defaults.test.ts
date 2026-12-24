import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { classify, loadDecisionPolicy, setEventClasses } from "../decisions/policy.js";
import { initProject } from "../plugin/init.js";
import { followDefaults, parseOwnerDefaults } from "./defaults.js";
import { answerSource, loadQuestions, readAnswers, recordAnswer } from "./kickoff.js";

const factory = resolve("factory");
const day = "2026-01-02";
const crucial = "approvals=Only crucial decisions";
const tmp = () => mkdtempSync(join(tmpdir(), "defaults-"));

/** A project that was set up before the owner had defaults. */
function oldHome() {
  const home = join(tmp(), "home");
  initProject(factory, tmp(), home);
  return home;
}
const cls = (home: string, event: string) => classify(loadDecisionPolicy(home, "decisions.yml"), event).class;
const follow = (home: string, text?: string, source = factory) => followDefaults(source, home, text, day);
const approvals = loadQuestions(factory).find((q) => q.id === "approvals")!;

describe("parseOwnerDefaults", () => {
  it("reads answers with = in them and reports what it cannot read", () => {
    const r = parseOwnerDefaults(" approvals = Only crucial decisions ;stack=a=b;; budget= ;nonsense;");
    expect([...r.answers]).toEqual([
      ["approvals", "Only crucial decisions"],
      ["stack", "a=b"],
    ]);
    expect(r.ignored).toHaveLength(2);
    expect(parseOwnerDefaults(undefined)).toEqual({ answers: new Map(), ignored: [] });
  });
});

describe("the owner's defaults", () => {
  it("answer the kickoff of a new project and set its policy", () => {
    const home = join(tmp(), "home");
    const r = initProject(factory, tmp(), home, undefined, `${crucial}; license=MIT`);
    expect(readAnswers(home).get("approvals")).toBe("Only crucial decisions");
    expect(readAnswers(home).get("license")).toBe("MIT");
    expect(answerSource(home, "license")).toBe("owner default");
    for (const e of ["merge_to_main", "release", "new_dependency"])
      expect([e, cls(home, e)]).toEqual([e, "fyi"]);
    for (const e of ["deploy", "delete_data", "security_exception", "spend_over_limit"])
      expect([e, cls(home, e)]).toEqual([e, "ask"]);
    expect(r.updated).toContain("decisions.yml: merge_to_main (fyi)");
    expect(r.notes).toEqual([]);
  });

  it("reach a project that is set up already, once", () => {
    const home = oldHome();
    expect(follow(home, crucial).updated).toContain("decisions.yml: release (fyi)");
    expect(cls(home, "release")).toBe("fyi");
    const before = readFileSync(join(home, "decisions.yml"), "utf8");
    expect(follow(home, crucial)).toEqual({ updated: [], notes: [] });
    expect(readFileSync(join(home, "decisions.yml"), "utf8")).toBe(before);
  });

  it("leave a question alone that the project answered itself", () => {
    const home = oldHome();
    recordAnswer(home, approvals, "Merges and product choices", "session", day);
    expect(follow(home, crucial)).toEqual({ updated: [], notes: [] });
    expect(cls(home, "merge_to_main")).toBe("ask");
    expect(readAnswers(home).get("approvals")).toBe("Merges and product choices");
  });

  it("keep what the project set in decisions.yml, and say so", () => {
    const home = oldHome();
    setEventClasses(home, { scope_change: "never" }, "x");
    const file = join(home, "decisions.yml");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        "why: A published version cannot be taken back",
        "why: I look first",
      ),
    );
    const r = follow(home, crucial);
    expect(cls(home, "scope_change")).toBe("never");
    expect(cls(home, "release")).toBe("fyi"); // only the class is a choice, not the words next to it
    expect(cls(home, "merge_to_main")).toBe("fyi");
    expect(r.notes).toEqual(['decisions.yml: scope_change stays "never", the project\'s own choice']);
  });

  it("follow a changed default, but not over a change made since", () => {
    const home = oldHome();
    follow(home, crucial);
    setEventClasses(home, { new_dependency: "never" }, "x");
    const r = follow(home, "approvals=Merges and product choices");
    expect(cls(home, "merge_to_main")).toBe("ask");
    expect(cls(home, "new_dependency")).toBe("never");
    expect(r.notes).toHaveLength(1);
    follow(home, crucial);
    expect(cls(home, "merge_to_main")).toBe("fyi");
  });

  it("keep an event that the project moved back after a default was applied", () => {
    const home = oldHome();
    follow(home, crucial);
    setEventClasses(home, { merge_to_main: "ask" }, "Shipping is the owner's call");
    const r = follow(home, "approvals=Only product choices");
    expect(cls(home, "merge_to_main")).toBe("ask");
    expect(cls(home, "release")).toBe("ask");
    expect(r.notes).toEqual(['decisions.yml: merge_to_main stays "ask", the project\'s own choice']);
  });

  it("do not take other spacing for another answer", () => {
    const home = oldHome();
    follow(home, "approvals=Only  crucial   decisions");
    setEventClasses(home, { merge_to_main: "ask" }, "x");
    expect(follow(home, "approvals=Only  crucial   decisions").updated).toEqual([]);
    expect(cls(home, "merge_to_main")).toBe("ask");
  });

  it("know the shipped policy when the home's own questions have none", () => {
    const home = oldHome();
    writeFileSync(
      join(home, "templates", "kickoff.yml"),
      "questions:\n  - { id: approvals, title: A?, context: c, options: [{ label: Only crucial decisions }] }\n",
    );
    follow(home, crucial);
    expect(cls(home, "merge_to_main")).toBe("fyi");
  });

  it("compare with the defaults the project was given, when the factory's changed", () => {
    const home = oldHome();
    const source = join(tmp(), "factory");
    cpSync(factory, source, { recursive: true });
    const file = join(source, "decisions.yml");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace("why: Shipping is the owner's call", "why: New words"),
    );
    follow(home, crucial, source);
    expect(cls(home, "merge_to_main")).toBe("fyi");
  });

  it("never take a decision from the owner that is always theirs", () => {
    const home = oldHome();
    const file = join(home, "templates", "kickoff.yml");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replaceAll(
        "merge_to_main: fyi",
        "merge_to_main: fyi\n          deploy: fyi",
      ),
    );
    const before = readFileSync(join(home, "decisions.yml"), "utf8");
    const r = follow(home, crucial);
    expect(r.notes.join()).toMatch(/refused.*deploy/s);
    expect(readFileSync(join(home, "decisions.yml"), "utf8")).toBe(before);
    expect(readAnswers(home).has("approvals")).toBe(false);
  });

  it("report an unknown question and an answer that is no option", () => {
    const home = oldHome();
    const r = follow(home, "nope=x; approvals=Ask me everything");
    expect(r.notes).toHaveLength(2);
    expect(r.notes[0]).toContain('no kickoff question "nope"');
    expect(r.notes[1]).toContain("decisions.yml unchanged");
    expect(cls(home, "merge_to_main")).toBe("ask");
  });

  it("do not stop a home whose decisions.yml does not load", () => {
    const home = oldHome();
    writeFileSync(join(home, "decisions.yml"), "ask: nonsense\n");
    expect(follow(home, crucial).notes.join()).toMatch(/not applied/);
  });
});

describe("answers a repository shows", () => {
  it("are allowed for the product's facts, never for the owner's decisions", () => {
    const from = loadQuestions(factory).filter((q) => q.from_repo).map((q) => q.id); // prettier-ignore
    expect(from).toEqual(expect.arrayContaining(["stack", "hosting", "license"]));
    for (const id of ["approvals", "budget", "quality", "privacy"]) expect(from).not.toContain(id);
  });

  it("know the shipped mark for a home with questions from before", () => {
    const home = tmp();
    mkdirSync(join(home, "templates"));
    writeFileSync(
      join(home, "templates", "kickoff.yml"),
      "questions:\n  - { id: stack, title: S?, context: c, options: [{ label: TS }] }\n  - { id: own, title: O?, context: c, options: [{ label: x }] }\n",
    );
    expect(loadQuestions(home, factory).map((q) => [q.id, q.from_repo ?? false])).toEqual([
      ["stack", true],
      ["own", false],
    ]);
  });
});

describe("the command", () => {
  const dir = tmp();
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(
      process.execPath,
      [resolve("factory/bin/factory.mjs"), "--project", join(dir, "app"), ...args],
      {
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          HOME: dir,
          FACTORY_HOMES: join(dir, "homes"),
          FACTORY_OWNER_DEFAULTS: crucial,
          ...env,
        },
      },
    );
  mkdirSync(join(dir, "app"));

  it("init applies them; --from-repo answers only what a repository shows, once", () => {
    expect(run(["init"]).stdout).toContain("kickoff.md: approvals (owner default)");
    expect(JSON.parse(run(["kickoff", "--list"]).stdout).open.map((q: { id: string }) => q.id)).not.toContain(
      "approvals",
    );
    expect(run(["kickoff-answer", "stack", "--from-repo", "Go"]).status).toBe(0);
    expect(answerSource(join(dir, "homes", "app"), "stack")).toBe("repository");
    expect(run(["kickoff-answer", "stack", "--from-repo", "Rust"]).stderr).toMatch(/has an answer already/);
    expect(run(["kickoff-answer", "budget", "--from-repo", "none"]).stderr).toMatch(/owner's to answer/);
  }, 20_000);

  it("move-in applies them and says what stays; a job never changes its settings", () => {
    const file = join(dir, "app.tgz");
    const there = { FACTORY_HOMES: join(dir, "there"), FACTORY_OWNER_DEFAULTS: "" };
    run(["init"], there);
    setEventClasses(join(dir, "there", "app"), { release: "never" }, "x");
    expect(run(["move-out", file], there).status).toBe(0);
    const here = { FACTORY_HOMES: join(dir, "here") };
    expect(run(["move-in", file], here).stdout).toContain('release stays \\"never\\"');
    expect(cls(join(dir, "here", "app"), "merge_to_main")).toBe("fyi");
    const job = { FACTORY_HOMES: join(dir, "job"), FACTORY_HEADLESS: "1" };
    expect(run(["init"], job).stdout).not.toContain("owner default");
  }, 30_000);

  it("stops before it writes a home that the cloud session would lose", () => {
    const cloud = { CLAUDE_CODE_REMOTE: "true", FACTORY_STORAGE: join(dir, "app") };
    const homes = join(dir, "lost");
    const r = run(["init"], { ...cloud, FACTORY_HOMES: homes });
    expect(r.status).toBe(6);
    expect(r.stderr).toContain("Set FACTORY_HOMES=");
    expect(existsSync(homes)).toBe(false);
    expect(run(["lead-prompt"], { ...cloud, FACTORY_HOMES: homes }).stdout).toMatch(/^STOP: /);
    expect(run(["init"], { ...cloud, FACTORY_STORAGE: "/nowhere" }).stdout).toContain("no lasting storage");
  }, 20_000);
});
