import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { type BudgetConfig, checkBudgets, countMustDos, loadBudgetConfig } from "./budgets.js";

const config: BudgetConfig = {
  budgets: [{ files: ".claude/skills/*/SKILL.md", max_tokens: 10 }],
  prefix_files: [],
  roles: { files: ".claude/agents/*.md", section: "## Must", max_must_dos: 2 },
};

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "factory-ctx-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

describe("countMustDos", () => {
  it("counts bullets under the section only", () => {
    const md = "# Role\n\n## Must\n- a\n- b\n1. c\n\n## Never\n- d\n";
    expect(countMustDos(md, "## Must")).toBe(3);
  });

  it("returns 0 without the section", () => {
    expect(countMustDos("# Role\n- a\n", "## Must")).toBe(0);
  });
});

describe("checkBudgets", () => {
  it("passes files within budget", async () => {
    const root = repo({ ".claude/skills/a/SKILL.md": "short", ".claude/agents/x.md": "## Must\n- a\n" });
    const { violations, reports } = await checkBudgets(root, config);
    expect(violations).toEqual([]);
    expect(reports).toHaveLength(1);
  });

  it("flags a file over its token budget", async () => {
    const root = repo({ ".claude/skills/a/SKILL.md": "x".repeat(200) });
    const { violations } = await checkBudgets(root, config);
    expect(violations).toMatchObject([{ file: ".claude/skills/a/SKILL.md", kind: "tokens", limit: 10 }]);
  });

  it("flags a role with too many must-dos", async () => {
    const root = repo({ ".claude/agents/x.md": "## Must\n- a\n- b\n- c\n" });
    const { violations } = await checkBudgets(root, config);
    expect(violations).toMatchObject([{ file: ".claude/agents/x.md", kind: "must_dos", actual: 3 }]);
  });

  it("uses an injected exact counter", async () => {
    const root = repo({ ".claude/skills/a/SKILL.md": "anything" });
    const { reports } = await checkBudgets(root, config, async () => ({ tokens: 99, exact: true }));
    expect(reports[0]).toMatchObject({ tokens: 99, exact: true });
  });
});

describe("repo config", () => {
  it("is valid", () => {
    expect(() => loadBudgetConfig(process.cwd())).not.toThrow();
  });
});
