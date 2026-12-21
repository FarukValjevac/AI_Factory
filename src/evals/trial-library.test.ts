import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stringify, parse } from "yaml";
import { describe, expect, it } from "vitest";
import { activateTrialRole } from "./run.js";

function workdir(): string {
  const w = mkdtempSync(join(tmpdir(), "trial-lib-"));
  mkdirSync(join(w, "factory", "agent-library"), { recursive: true });
  const cfg = parse(readFileSync(join(process.cwd(), "factory", "activation.yml"), "utf8"));
  cfg.trials = {
    scout: { level: "L1", job_types: ["feature"], issue: 1, hypothesis: "a scout lowers cost per task" },
  };
  writeFileSync(join(w, "factory", "activation.yml"), stringify(cfg));
  return w;
}

describe("activateTrialRole with the agent library", () => {
  it("loads a library candidate into the eval copy's agents", () => {
    const w = workdir();
    writeFileSync(
      join(w, "factory", "agent-library", "scout.md"),
      "---\nname: scout\ndescription: d\n---\nbody\n",
    );
    activateTrialRole(w, "scout");
    expect(readFileSync(join(w, ".claude", "agents", "scout.md"), "utf8")).toContain("name: scout");
    const cfg = parse(readFileSync(join(w, "factory", "activation.yml"), "utf8"));
    expect(cfg.job_types.feature.roles).toContain("scout");
  });

  it("refuses a role that is nowhere", () => {
    const w = workdir();
    expect(() => activateTrialRole(w, "scout")).toThrow(/neither/);
    expect(existsSync(join(w, ".claude", "agents", "scout.md"))).toBe(false);
  });
});
