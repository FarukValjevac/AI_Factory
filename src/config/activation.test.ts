import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { readFileSync } from "node:fs";
import { ActivationSchema, loadActivation, missingRoleFiles, rolesFor, withTrialRole } from "./activation.js";

const raw = () => parse(readFileSync("factory/activation.yml", "utf8"));

describe("factory/activation.yml", () => {
  it("is valid", () => {
    expect(() => loadActivation(process.cwd())).not.toThrow();
  });

  it("maps a job type to roles with model and effort", () => {
    const roles = rolesFor(loadActivation(process.cwd()), "bug_fix");
    expect(roles).toContainEqual({ role: "reviewer", level: "L3", model: "opus", effort: "high" });
  });

  it("accepts a level written as strong, mid or cheap", () => {
    const levels = { ...raw().levels, L1: { model: "cheap", effort: "low" } };
    expect(ActivationSchema.safeParse({ ...raw(), levels }).success).toBe(true);
    const bad = { ...raw().levels, L1: { model: "tiny", effort: "low" } };
    expect(ActivationSchema.safeParse({ ...raw(), levels: bad }).success).toBe(false);
  });

  it("rejects unknown job types", () => {
    expect(() => rolesFor(loadActivation(process.cwd()), "nope")).toThrow(/unknown job type/);
  });
});

describe("ActivationSchema", () => {
  it("defaults extra job tools to none and rejects malformed ones", () => {
    expect(ActivationSchema.parse(raw()).jobs.extra_allowed_tools).toEqual([]);
    const ok = { ...raw(), jobs: { extra_allowed_tools: ["Bash(npm install *)", "WebFetch"] } };
    expect(ActivationSchema.parse(ok).jobs.extra_allowed_tools).toHaveLength(2);
    const bad = { ...raw(), jobs: { extra_allowed_tools: ["npm install"] } };
    expect(ActivationSchema.safeParse(bad).success).toBe(false);
  });

  it("defaults the orchestrator to claude and needs a model for opencode", () => {
    expect(ActivationSchema.parse(raw()).orchestrator).toEqual({ name: "claude" });
    const with_ = (orchestrator: object) => ActivationSchema.safeParse({ ...raw(), orchestrator });
    expect(with_({ name: "codex" }).success).toBe(true);
    expect(with_({ name: "opencode" }).success).toBe(false);
    expect(with_({ name: "opencode", model: "openrouter/qwen/qwen3-coder" }).success).toBe(true);
    expect(with_({ name: "kimi" }).success).toBe(false);
  });

  it("rejects a job with more implementers than the cap", () => {
    const cfg = raw();
    cfg.job_types.feature.max_implementers = 9;
    expect(ActivationSchema.safeParse(cfg).success).toBe(false);
  });

  it("rejects a job that names an unknown role", () => {
    const cfg = raw();
    cfg.job_types.feature.roles.push("astronaut");
    expect(ActivationSchema.safeParse(cfg).success).toBe(false);
  });

  it("requires escalation to end with the owner", () => {
    const cfg = raw();
    cfg.escalation.L3 = "L3";
    expect(ActivationSchema.safeParse(cfg).success).toBe(false);
  });
});

describe("missingRoleFiles", () => {
  it("finds an agent file for every configured role in this repo", () => {
    expect(missingRoleFiles(loadActivation(process.cwd()), process.cwd())).toEqual([]);
  });

  it("reports roles without an agent file", () => {
    const cfg = loadActivation(process.cwd());
    expect(missingRoleFiles(cfg, "/nonexistent")).toEqual([
      ...Object.keys(cfg.roles),
      ...Object.keys(cfg.trials),
    ]);
  });
});

describe("trials", () => {
  const withTrial = () => {
    const cfg = raw();
    cfg.trials = {
      scout: {
        level: "L1",
        job_types: ["feature"],
        issue: 45,
        hypothesis: "Cuts lead context cost per task",
      },
    };
    return cfg;
  };

  it("accepts a trial role that no job type uses", () => {
    expect(ActivationSchema.safeParse(withTrial()).success).toBe(true);
  });

  it("rejects a job type that uses a trial role outside a trial", () => {
    const cfg = withTrial();
    cfg.job_types.feature.roles.push("scout");
    const r = ActivationSchema.safeParse(cfg);
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(/on trial/);
  });

  it("rejects a trial for a core role, an unknown job type, or without a hypothesis", () => {
    const core = withTrial();
    core.trials.reviewer = {
      level: "L3",
      job_types: ["feature"],
      issue: 1,
      hypothesis: "already exists here",
    };
    expect(ActivationSchema.safeParse(core).success).toBe(false);
    const job = withTrial();
    job.trials.scout.job_types = ["moon_landing"];
    expect(ActivationSchema.safeParse(job).success).toBe(false);
    const hyp = withTrial();
    delete hyp.trials.scout.hypothesis;
    expect(ActivationSchema.safeParse(hyp).success).toBe(false);
  });

  it("withTrialRole makes the role core in its job types only", () => {
    const cfg = withTrialRole(ActivationSchema.parse(withTrial()), "scout");
    expect(cfg.roles.scout).toBe("L1");
    expect(cfg.trials).toEqual({});
    expect(cfg.job_types.feature?.roles).toContain("scout");
    expect(cfg.job_types.bug_fix?.roles).not.toContain("scout");
    expect(rolesFor(cfg, "feature")).toContainEqual({
      role: "scout",
      level: "L1",
      model: "haiku",
      effort: "low",
    });
  });

  it("withTrialRole refuses a role that is not on trial", () => {
    expect(() => withTrialRole(loadActivation(process.cwd()), "reviewer")).toThrow(/not on trial/);
  });

  it("reports a trial role without an agent file", () => {
    expect(missingRoleFiles(ActivationSchema.parse(withTrial()), process.cwd())).toEqual(["scout"]);
  });
});
