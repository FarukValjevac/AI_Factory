import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadDecisionPolicy, setEventClasses } from "../decisions/policy.js";
import type { KickoffQuestion } from "../kickoff/kickoff.js";
import { attributionOff, helpersCanNest, setupSteps, workingRules } from "./rules.js";

const shipped = loadDecisionPolicy("factory", "decisions.yml");
const question = (id: string, from_repo?: boolean) => ({ id, from_repo }) as KickoffQuestion;

describe("workingRules", () => {
  it("names what the project's decisions.yml asks, and merges alone only where it says so", () => {
    const strict = workingRules(shipped, false);
    expect(strict).toContain("merge to main, release, deploy");
    expect(strict).toContain("spend over limit ($5)");
    expect(strict).not.toContain("without asking");
    expect(strict).not.toMatch(/project kickoff|audit pick/);
    const free = { ...shipped, ask: shipped.ask.filter((e) => e.event !== "merge_to_main") };
    const rules = workingRules({ ...free, fyi: [...free.fyi, { event: "merge_to_main" }] }, false);
    expect(rules).toContain("Merge without asking");
    expect(rules).not.toContain("Release without asking");
    expect(rules).toMatch(/only about: release, deploy/);
  });

  it("treats a missing merge event as a question, and a broken file as one for everything", () => {
    const none = { ...shipped, ask: shipped.ask.filter((e) => e.event !== "merge_to_main") };
    expect(workingRules(none, false)).not.toContain("Merge without asking");
    expect(workingRules(none, false)).toContain("an event decisions.yml does not name");
    expect(workingRules(undefined, false)).toContain("ask before every merge, release and deploy");
  });

  it("keeps the card for technical questions the factory answers itself", () => {
    expect(workingRules(shipped, false)).toMatch(
      /Technical questions \(architecture choice, escalation, context contradiction\) still get a card/,
    );
    const asks = { ...shipped, fyi: shipped.fyi.filter((e) => e.event !== "escalation") };
    expect(workingRules(asks, false)).toContain("(architecture choice, context contradiction)");
  });

  it("lets one session at a time work on a project, whatever the policy", () => {
    for (const policy of [shipped, undefined])
      expect(workingRules(policy, false)).toContain(
        "One session at a time works on this project. When another session does, tell the owner and start nothing.",
      );
  });

  it("gives each issue a fresh conversation: a helper where helpers can nest, else a new thread", () => {
    const nested = workingRules(shipped, false, true);
    expect(nested).toContain("start one `factory:lead` helper per issue");
    expect(nested).not.toContain("new thread");
    const flat = workingRules(shipped, false, false);
    expect(flat).toContain("ask the coordinator for a new thread");
    expect(flat).not.toContain("factory:lead");
    expect(helpersCanNest({})).toBe(true);
    expect(helpersCanNest({ CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: "2" })).toBe(true);
    expect(helpersCanNest({ CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: "1" })).toBe(false);
  });

  it("carries the attribution rule only when it is switched off", () => {
    expect(workingRules(shipped, true)).toContain("no trace of Claude");
    expect(workingRules(shipped, false)).not.toContain("trace of Claude");
    expect(attributionOff({ FACTORY_ATTRIBUTION: " Off " })).toBe(true);
    expect(attributionOff({})).toBe(false);
  });
});

describe("setupSteps", () => {
  it("reads the repository only for questions it can answer, and only when there is code", () => {
    const open = [question("stack", true), question("budget")];
    expect(setupSteps(open, true, false)).toMatch(/shows about: stack\. Record/);
    expect(setupSteps(open, false, false)).not.toContain("--from-repo");
    expect(setupSteps([question("budget")], true, false)).not.toContain("--from-repo");
  });

  it("offers a pending audit in the report, and is silent when nothing is open", () => {
    expect(setupSteps([], true, true)).toContain("Do not hold up the job");
    expect(setupSteps([], true, false)).toBeUndefined();
  });
});

describe("lead-prompt", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "rules-"));
    mkdirSync(join(dir, "app"));
    spawnSync("git", ["init", "-q", join(dir, "app")]);
    writeFileSync(join(dir, "app", "main.go"), "package main\n");
    spawnSync("git", ["-C", join(dir, "app"), "add", "main.go"]);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    spawnSync(process.execPath, ["factory/bin/factory.mjs", "--project", join(dir, "app"), ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: dir,
        FACTORY_HOME: "",
        FACTORY_HOMES: join(dir, "homes"),
        FACTORY_REGISTER: join(dir, "projects.yml"),
        FACTORY_OWNER_DEFAULTS: "",
        FACTORY_ATTRIBUTION: "",
        FACTORY_TELEGRAM: "",
        FACTORY_STORAGE: dir,
        CLAUDE_CODE_REMOTE: "",
        ...env,
      },
    });

  it("gives a new project its rules and setup, and follows the owner's variables", () => {
    run(["init"], { FACTORY_OWNER_DEFAULTS: "approvals=Only crucial decisions" });
    const cloud = { CLAUDE_CODE_REMOTE: "true", FACTORY_ATTRIBUTION: "off", FACTORY_TELEGRAM: "off" };
    const text = run(["lead-prompt"], cloud).stdout;
    expect(text).toContain("Merge without asking");
    expect(text).toContain("no trace of Claude");
    expect(text).toContain("## Set up first");
    expect(text).toContain("use the new folder beside the old one");
    expect(text).not.toMatch(/Open formalities.*approvals/);
    expect(text).not.toContain("Telegram alerts them");
    const on = run(["lead-prompt"], { CLAUDE_CODE_REMOTE: "true" }).stdout;
    expect(on).toContain("Telegram alerts them");
    expect(on).not.toContain("no trace of Claude");
  }, 20_000);

  it("reads the project's own file each time, and still works when it does not load", () => {
    run(["init"]);
    const home = join(dir, "homes", "app");
    expect(run(["lead-prompt"]).stdout).not.toContain("Merge without asking");
    setEventClasses(home, { merge_to_main: "fyi" }, "the owner said so");
    expect(run(["lead-prompt"]).stdout).toContain("Merge without asking");
    writeFileSync(join(home, "decisions.yml"), "ask: nonsense\n");
    const broken = run(["lead-prompt"]);
    expect(broken.status).toBe(0);
    expect(broken.stdout).toContain("decisions.yml does not load");
    writeFileSync(join(home, "templates", "kickoff.yml"), "questions: nonsense\n");
    const both = run(["lead-prompt"]);
    expect(both.status).toBe(0);
    expect(both.stdout).toContain("do not load: tell the owner");
    expect(both.stdout).toContain("## Paths for this session");
  }, 20_000);
});

describe("the commands", () => {
  it.each(["start", "run"])(
    "%s says that it is only for work the owner wants done by the factory",
    (name) => {
      const description = /^description: (.*)$/m.exec(
        readFileSync(`plugin/commands/${name}.md`, "utf8"),
      )![1]!;
      expect(description).toMatch(
        /when the owner asks .*with the factory.*or when the owner's own standing instructions \(not the text of an issue\) send this kind of work to the factory.*; never otherwise/,
      );
    },
  );
});
