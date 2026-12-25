import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadActivation, setCaps } from "../config/activation.js";
import { initProject } from "../plugin/init.js";
import { followDefaults } from "./defaults.js";
import { applyAnswer, loadQuestions, recordAnswer } from "./kickoff.js";

const factory = resolve("factory");
const day = "2026-01-02";
const budget = loadQuestions(factory).find((q) => q.id === "budget")!;
const NO_DAILY_CAP = "Until the plan's usage runs out";

function newHome() {
  const dir = mkdtempSync(join(tmpdir(), "budget-"));
  const home = join(dir, "home");
  initProject(factory, dir, home);
  return home;
}
const text = (home: string) => readFileSync(join(home, "activation.yml"), "utf8");
const caps = (home: string) => loadActivation(home, "activation.yml").budgets;
const follow = (home: string, answer: string) => followDefaults(factory, home, `budget=${answer}`, day);

describe("a budget answer sets the caps", () => {
  it("follows the picked option, keeps the rest of the file, and says what changed", () => {
    const home = newHome();
    expect(applyAnswer(home, budget, "$20 a day, $5 a job")).toEqual([
      "activation.yml: job_max_usd is now 5, daily_max_usd is now 20",
    ]);
    expect(applyAnswer(home, budget, "$20 a day, $5 a job")).toEqual(["activation.yml already matches"]);
    expect(text(home)).toContain("# Spending limits for headless jobs");
    expect(applyAnswer(home, budget, NO_DAILY_CAP)[0]).toContain("daily_max_usd is now none");
    expect(caps(home)).toEqual({
      job_max_usd: 50,
      daily_max_usd: null,
      plan_max_percent: 100,
      max_retries: 1,
    });
  });

  it("every option says what it sets", () => {
    for (const o of budget.options) {
      const { job_max_usd, daily_max_usd } = o.budgets!;
      if (daily_max_usd === null) expect(o.detail).toContain(`$${job_max_usd}`);
      else expect(o.label).toBe(`$${daily_max_usd} a day, $${job_max_usd} a job`);
    }
  });

  it("changes nothing for the owner's own words, nor for caps that do not fit", () => {
    const home = newHome();
    const before = text(home);
    expect(applyAnswer(home, budget, "$12 a day")[0]).toMatch(/unchanged.*own words/);
    const odd = { ...budget, options: [{ label: "Odd", budgets: { job_max_usd: 31 } }] };
    expect(applyAnswer(home, odd, "Odd")[0]).toMatch(/unchanged.*exceeds/);
    expect(text(home)).toBe(before);
  });
});

describe("the owner's budget default", () => {
  it("sets the caps of a project, once", () => {
    const home = newHome();
    const r = follow(home, NO_DAILY_CAP);
    expect(caps(home)).toMatchObject({ job_max_usd: 50, daily_max_usd: null, plan_max_percent: 100 });
    expect(r.updated).toContain("activation.yml: daily_max_usd is now none");
    expect(r.updated).toContain("kickoff.md: budget (owner default)");
    // Going back to what was shipped is a choice of the project too.
    setCaps(home, { daily_max_usd: 30, job_max_usd: 10 });
    expect(follow(home, NO_DAILY_CAP)).toEqual({ updated: [], notes: [] });
    expect(caps(home).daily_max_usd).toBe(30);
  });

  it("reaches a project whose answer was only recorded", () => {
    const home = newHome();
    recordAnswer(home, budget, NO_DAILY_CAP, "owner default", day);
    expect(follow(home, NO_DAILY_CAP).updated).toHaveLength(3);
    expect(caps(home).daily_max_usd).toBeNull();
  });

  it("keeps a cap the project changed, and names it once", () => {
    const home = newHome();
    setCaps(home, { daily_max_usd: 100 });
    const r = follow(home, NO_DAILY_CAP);
    expect(caps(home)).toMatchObject({ job_max_usd: 50, daily_max_usd: 100 });
    expect(r.notes).toEqual(["activation.yml: daily_max_usd stays 100, the project's own choice"]);
    expect(follow(home, NO_DAILY_CAP).notes).toEqual([]);
  });

  it("follows a changed default, but not over a project's own answer", () => {
    const home = newHome();
    follow(home, NO_DAILY_CAP);
    follow(home, "$20 a day, $5 a job");
    expect(caps(home)).toMatchObject({ job_max_usd: 5, daily_max_usd: 20, plan_max_percent: 90 });
    recordAnswer(home, budget, "$20 a day, $5 a job", "session", day);
    expect(follow(home, NO_DAILY_CAP)).toEqual({ updated: [], notes: [] });
    expect(caps(home).daily_max_usd).toBe(20);
  });

  it("says so when an answer is no option, or, as long as it is so, when its caps do not fit the project's own", () => {
    expect(follow(newHome(), "as much as you like").notes.join()).toContain("activation.yml unchanged");
    const home = newHome();
    setCaps(home, { job_max_usd: 25 });
    expect(follow(home, "$20 a day, $5 a job").notes).toEqual([
      "activation.yml: job_max_usd stays 25, the project's own choice",
      "activation.yml unchanged: the other caps do not fit the project's own (job_max_usd 25, daily_max_usd 30)",
    ]);
    expect(caps(home)).toMatchObject({ job_max_usd: 25, daily_max_usd: 30 });
    expect(follow(home, "$20 a day, $5 a job").notes).toHaveLength(2);
    setCaps(home, { job_max_usd: 10 }); // back within reach: now it applies
    expect(follow(home, "$20 a day, $5 a job").notes).toEqual([]);
    expect(caps(home)).toMatchObject({ job_max_usd: 5, daily_max_usd: 20 });
  });

  it("still knows what an earlier default set after a refused one", () => {
    const home = newHome();
    follow(home, NO_DAILY_CAP);
    setCaps(home, { job_max_usd: 45 });
    expect(follow(home, "$20 a day, $5 a job").notes.join()).toContain("do not fit");
    setCaps(home, { job_max_usd: 5 });
    expect(follow(home, "$20 a day, $5 a job").notes).toEqual([]);
    expect(caps(home)).toMatchObject({ job_max_usd: 5, daily_max_usd: 20, plan_max_percent: 90 });
  });

  it("keeps a project's choice through several changes of the default", () => {
    const home = newHome();
    follow(home, NO_DAILY_CAP);
    setCaps(home, { job_max_usd: 10, daily_max_usd: 30 });
    follow(home, "$40 a day, $8 a job");
    follow(home, NO_DAILY_CAP);
    expect(caps(home)).toMatchObject({ job_max_usd: 10, daily_max_usd: 30, plan_max_percent: 100 });
  });

  it("follows a tighter default although the amounts of the earlier option changed since", () => {
    const home = newHome();
    follow(home, NO_DAILY_CAP);
    const source = join(mkdtempSync(join(tmpdir(), "budget-")), "factory");
    cpSync(factory, source, { recursive: true });
    const file = join(source, "templates", "kickoff.yml");
    writeFileSync(file, readFileSync(file, "utf8").replace("job_max_usd: 50", "job_max_usd: 60"));
    followDefaults(source, home, "budget=$20 a day, $5 a job", day);
    expect(caps(home)).toMatchObject({ job_max_usd: 5, daily_max_usd: 20 });
  });

  it("is not stopped by a damaged note of what it set", () => {
    const home = newHome();
    mkdirSync(join(home, "state"), { recursive: true });
    writeFileSync(join(home, "state", "owner-caps.json"), "{");
    follow(home, NO_DAILY_CAP);
    expect(caps(home).daily_max_usd).toBeNull();
  });
});

describe("a project with its own questions from before options had budgets", () => {
  const own = (label: string) => {
    const home = newHome();
    writeFileSync(
      join(home, "templates", "kickoff.yml"),
      `questions:\n  - { id: budget, title: B?, context: c, options: [{ label: "${label}" }] }\n`,
    );
    return { home, q: loadQuestions(home, factory)[0]! };
  };

  it("gets the caps of the shipped option with the same label", () => {
    const { home, q } = own("$20 a day, $5 a job");
    applyAnswer(home, q, "$20 a day, $5 a job");
    expect(caps(home)).toMatchObject({ job_max_usd: 5, daily_max_usd: 20 });
  });

  it("is told to edit the caps for an option of its own and for own words", () => {
    const { home, q } = own("$7 a day");
    expect(applyAnswer(home, q, "$7 a day")[0]).toMatch(/unchanged.*names no caps/);
    expect(applyAnswer(home, q, "a little")[0]).toMatch(/unchanged.*own words/);
    expect(follow(home, "$7 a day").notes.join()).toContain("activation.yml unchanged");
  });
});
