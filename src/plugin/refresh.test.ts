import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadActivation } from "../config/activation.js";
import { classify, loadDecisionPolicy } from "../decisions/policy.js";
import { initProject } from "./init.js";
import { refreshHome } from "./refresh.js";

/** A factory folder that can be changed, and a home filled from it. */
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "refresh-"));
  const source = join(dir, "factory");
  for (const f of ["activation.yml", "decisions.yml", "templates", "golden-examples"])
    cpSync(resolve("factory", f), join(source, f), { recursive: true });
  const home = join(dir, "home");
  initProject(source, join(dir, "project"), home);
  const edit = (file: string, from: string, to: string) => {
    const s = readFileSync(file, "utf8");
    expect(s).toContain(from);
    writeFileSync(file, s.replace(from, to));
  };
  return { source, home, edit };
}

describe("refreshHome", () => {
  it("changes nothing when the home is current", () => {
    const { source, home } = setup();
    const before = readFileSync(join(home, "activation.yml"), "utf8");
    expect(refreshHome(source, home)).toEqual([]);
    expect(readFileSync(join(home, "activation.yml"), "utf8")).toBe(before);
  });

  it("follows new defaults, keeps the owner's edits and never moves an existing budget", () => {
    const { source, home, edit } = setup();
    edit(
      join(home, "activation.yml"),
      "L2: { model: opus, effort: medium }",
      "L2: { model: sonnet, effort: low }",
    );
    edit(join(home, "templates", "spec.md"), "#", "# Mine");
    edit(
      join(source, "activation.yml"),
      "L2: { model: opus, effort: medium }",
      "L2: { model: opus, effort: high }",
    );
    edit(
      join(source, "activation.yml"),
      "L1: { model: haiku, effort: low }",
      "L1: { model: haiku, effort: medium }",
    );
    edit(join(source, "activation.yml"), "daily_max_usd: 30", "daily_max_usd: 300");
    edit(join(source, "templates", "spec.md"), "#", "# New");
    edit(join(source, "templates", "plan.md"), "#", "# New");
    expect(refreshHome(source, home).sort()).toEqual([
      "activation.yml: levels.L1.effort",
      "templates/plan.md",
    ]);
    const a = loadActivation(home, "activation.yml");
    expect(a.levels.L2).toEqual({ model: "sonnet", effort: "low" });
    expect(a.levels.L1.effort).toBe("medium");
    expect(a.budgets.daily_max_usd).toBe(30);
    expect(readFileSync(join(home, "templates", "spec.md"), "utf8")).toContain("# Mine");
    expect(readFileSync(join(home, "activation.yml"), "utf8")).toContain(
      "# Who takes over when a level is stuck.",
    );
  });

  it("adds what is missing in a home from before, and leaves removed entries out", () => {
    const { source, home, edit } = setup();
    edit(join(home, "activation.yml"), "  plan_max_percent: 90\n", "");
    // Removed by the owner after it was a default: stays out.
    expect(refreshHome(source, home)).toEqual([]);
    edit(join(home, "state", "defaults", "activation.yml"), "  plan_max_percent: 90\n", "");
    expect(refreshHome(source, home)).toEqual(["activation.yml: budgets.plan_max_percent"]);
  });

  it("adds new decision events without changing how the owner classified the others", () => {
    const { source, home, edit } = setup();
    edit(join(home, "decisions.yml"), "  - event: pr_opened\n", "");
    edit(join(home, "decisions.yml"), "never:\n", "never:\n  - event: pr_opened\n");
    edit(join(source, "decisions.yml"), "fyi:\n", "fyi:\n  - event: brand_new\n");
    expect(refreshHome(source, home)).toEqual(["decisions.yml: brand_new (fyi)"]);
    const p = loadDecisionPolicy(home, "decisions.yml");
    expect([classify(p, "pr_opened").class, classify(p, "brand_new").class]).toEqual(["never", "fyi"]);
  });

  it("leaves a file it cannot read as it is", () => {
    const { source, home } = setup();
    writeFileSync(join(home, "decisions.yml"), "ask: nonsense\n");
    expect(refreshHome(source, home)).toEqual([]);
    expect(readFileSync(join(home, "decisions.yml"), "utf8")).toBe("ask: nonsense\n");
  });
});
