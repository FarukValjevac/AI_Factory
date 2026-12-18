import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isProtected, loadAblationConfig, parsePiece, removeSection, stats, verdict } from "./ablate.js";

const config = { min_effect: 0.05, protected: [".claude/hooks", "AGENTS.md#Hooks"] };

describe("pieces", () => {
  it("parses files and sections", () => {
    expect(parsePiece("AGENTS.md#Pitfalls")).toEqual({ file: "AGENTS.md", section: "Pitfalls" });
    expect(parsePiece(".claude/agents/clerk.md")).toEqual({ file: ".claude/agents/clerk.md" });
  });

  it("protects listed sections and everything under listed folders", () => {
    expect(isProtected("AGENTS.md#Hooks", config)).toBe(true);
    expect(isProtected(".claude/hooks/guard-secrets.mjs", config)).toBe(true);
    expect(isProtected("AGENTS.md#Pitfalls", config)).toBe(false);
  });

  it("every protected piece in the repo's config exists", () => {
    for (const piece of loadAblationConfig(process.cwd()).protected) {
      const { file, section } = parsePiece(piece);
      expect(existsSync(file), piece).toBe(true);
      if (section) expect(() => removeSection(readFileSync(file, "utf8"), section), piece).not.toThrow();
    }
  });
});

describe("removeSection", () => {
  const md = "# Title\n\n## Keep\na\n\n## Drop\nb\n### Sub\nc\n\n## Next\nd\n";

  it("removes the section and its subsections, up to the next same-level heading", () => {
    expect(removeSection(md, "Drop")).toBe("# Title\n\n## Keep\na\n\n## Next\nd\n");
  });

  it("fails loudly when the section does not exist", () => {
    expect(() => removeSection(md, "Missing")).toThrow(/not found/);
  });
});

describe("verdict", () => {
  it("keeps a piece whose removal lowers the pass rate", () => {
    expect(verdict([0.8, 0.8, 0.8], [0.5, 0.55, 0.5], config, "AGENTS.md#Workflow")).toBe("keep");
  });

  it("deletes a piece whose removal changes nothing measurable", () => {
    expect(verdict([0.8, 0.75, 0.8], [0.8, 0.8, 0.75], config, "AGENTS.md#Pitfalls")).toBe("delete");
  });

  it("flags a piece whose removal raises the pass rate", () => {
    expect(verdict([0.5, 0.5, 0.5], [0.8, 0.8, 0.8], config, "AGENTS.md#Pitfalls")).toBe("was-hurting");
  });

  it("never proposes deleting a protected piece", () => {
    expect(verdict([0.8, 0.8], [0.8, 0.8], config, "AGENTS.md#Hooks")).toBe("keep (protected)");
  });

  it("treats a difference within the runs' spread as noise", () => {
    expect(stats([0.6, 1.0]).spread).toBeCloseTo(0.2);
    expect(verdict([0.6, 1.0], [0.5, 0.9], config, "AGENTS.md#Pitfalls")).toBe("delete");
  });
});
