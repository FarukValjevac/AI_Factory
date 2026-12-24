import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { classify, DecisionPolicySchema, loadDecisionPolicy, setEventClasses } from "./policy.js";

const policy = loadDecisionPolicy(process.cwd());

describe("factory/decisions.yml", () => {
  it.each([
    ["merge_to_main", "ask"],
    ["deploy", "ask"],
    ["new_dependency", "ask"],
    ["architecture_choice", "fyi"],
    ["escalation", "fyi"],
    ["spend_over_limit", "ask"],
    ["scope_change", "ask"],
    ["design_choice", "ask"],
    ["agent_or_skill_change", "ask"],
    ["pr_opened", "fyi"],
    ["cache_break", "fyi"],
    ["formatting", "never"],
  ])("classifies %s as %s", (event, cls) => {
    expect(classify(policy, event).class).toBe(cls);
  });

  it("asks about unknown events", () => {
    expect(classify(policy, "launch_rocket")).toMatchObject({ class: "ask", why: "Unknown event" });
  });

  it("uses per-event timeouts and limits", () => {
    expect(classify(policy, "deploy").timeoutMinutes).toBe(720);
    expect(classify(policy, "merge_to_main").timeoutMinutes).toBe(240);
    expect(classify(policy, "spend_over_limit").limitUsd).toBe(5);
  });
});

describe("DecisionPolicySchema", () => {
  const raw = () => parse(readFileSync("factory/decisions.yml", "utf8"));

  it("rejects an event listed in two classes", () => {
    const p = raw();
    p.never.push({ event: "deploy" });
    expect(DecisionPolicySchema.safeParse(p).success).toBe(false);
  });

  it("never lets a timeout pick an option", () => {
    const p = raw();
    p.defaults.on_timeout = "approve";
    expect(DecisionPolicySchema.safeParse(p).success).toBe(false);
  });

  it("lets a project delegate a decision, but never deploys, data deletion or security exceptions", () => {
    const move = (event: string) => {
      const p = raw();
      p.ask = p.ask.filter((e: { event: string }) => e.event !== event);
      p.fyi.push({ event });
      return DecisionPolicySchema.safeParse(p).success;
    };
    expect(move("merge_to_main")).toBe(true);
    for (const event of ["deploy", "delete_data", "security_exception"])
      expect(move(event), event).toBe(false);
  });

  it("requires a reason for every ask", () => {
    const p = raw();
    p.ask.push({ event: "something" });
    expect(DecisionPolicySchema.safeParse(p).success).toBe(false);
  });
});

describe("setEventClasses", () => {
  it("refuses to hand over what is always the owner's, and writes nothing", () => {
    const home = mkdtempSync(join(tmpdir(), "policy-"));
    const file = join(home, "decisions.yml");
    cpSync("factory/decisions.yml", file);
    const before = readFileSync(file, "utf8");
    expect(() => setEventClasses(home, { merge_to_main: "fyi", deploy: "fyi" }, "w")).toThrow(
      /always the owner/,
    );
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("works on lists that are or become empty", () => {
    const home = mkdtempSync(join(tmpdir(), "policy-"));
    const file = join(home, "decisions.yml");
    writeFileSync(
      file,
      "defaults: { unknown_event: ask, timeout_minutes: 5, on_timeout: pause }\nask:\n  - { event: a, why: x }\nfyi: []\nnever: []\n",
    );
    expect(setEventClasses(home, { a: "fyi", b: "ask" }, "w")).toEqual(["a", "b"]);
    const policy = loadDecisionPolicy(home, "decisions.yml");
    expect([classify(policy, "a").class, classify(policy, "b").why]).toEqual(["fyi", "w"]);
  });
});
