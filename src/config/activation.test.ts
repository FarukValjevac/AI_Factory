import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { readFileSync } from "node:fs";
import { ActivationSchema, loadActivation, missingRoleFiles, rolesFor } from "./activation.js";

const raw = () => parse(readFileSync("factory/activation.yml", "utf8"));

describe("factory/activation.yml", () => {
  it("is valid", () => {
    expect(() => loadActivation(process.cwd())).not.toThrow();
  });

  it("maps a job type to roles with model and effort", () => {
    const roles = rolesFor(loadActivation(process.cwd()), "bug_fix");
    expect(roles).toContainEqual({ role: "reviewer", level: "L3", model: "opus", effort: "high" });
  });

  it("rejects unknown job types", () => {
    expect(() => rolesFor(loadActivation(process.cwd()), "nope")).toThrow(/unknown job type/);
  });
});

describe("ActivationSchema", () => {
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
    expect(missingRoleFiles(cfg, "/nonexistent")).toEqual(Object.keys(cfg.roles));
  });
});
