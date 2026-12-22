import { describe, expect, it } from "vitest";
import type { CheckResult } from "./checks.js";
import { parseFindings, review, sampleFiles } from "./review.js";

const checks: CheckResult[] = [
  {
    id: "hotspots",
    area: "architecture",
    status: "info",
    detail: "",
    data: [{ file: "src/a.ts", changes: 9 }],
  },
  {
    id: "file-sizes",
    area: "architecture",
    status: "info",
    detail: "",
    data: [
      { file: "package-lock.json", lines: 9000 },
      { file: "src/big.ts", lines: 900 },
    ],
  },
  { id: "lint", area: "build", status: "fail", detail: "2 errors" },
];
const tracked = ["src/a.ts", "src/big.ts", "package-lock.json", "src/a.test.ts", "README.md"];
const files: Record<string, string> = {
  "src/a.ts": "a".repeat(100),
  "src/big.ts": "b".repeat(50_000),
  "src/a.test.ts": "t",
  "README.md": "# r",
};

describe("sampleFiles", () => {
  it("follows the checks, skips lockfiles and stays within the budget", () => {
    const s = sampleFiles(checks, tracked, (f) => files[f], 6_000);
    expect(s.map((x) => x.file)).toEqual(["src/a.ts", "src/big.ts", "src/a.test.ts", "README.md"]);
    expect(s.find((x) => x.file === "src/big.ts")!.truncated).toBe(true);
    expect(s.reduce((n, x) => n + x.text.length, 0)).toBeLessThanOrEqual(6_000 * 4);
  });
});

describe("parseFindings", () => {
  it("keeps valid items from a fenced answer and counts the rest", () => {
    const good = {
      area: "security",
      title: "No input check",
      evidence: "x",
      files: ["a.ts:3"],
      impact: "high",
      effort: "small",
    };
    const r = parseFindings("```json\n" + JSON.stringify([good, { title: "bad" }]) + "\n```");
    expect(r.findings).toEqual([good]);
    expect(r.dropped).toBe(1);
  });
});

describe("review", () => {
  it("calls the model once without tools and reports the budget", () => {
    const calls: string[][] = [];
    const finding = {
      area: "tests",
      title: "No tests for billing",
      evidence: "e",
      impact: "high",
      effort: "medium",
    };
    const stdout = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: JSON.stringify([finding]),
      total_cost_usd: 0.12,
      usage: {
        input_tokens: 900,
        output_tokens: 200,
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: 0,
      },
    });
    const r = review(
      { commit: "c", checks },
      { claude: (a) => (calls.push(a), stdout), tracked, read: (f) => files[f] },
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.slice(calls[0]!.indexOf("--tools"), calls[0]!.indexOf("--tools") + 2)).toEqual([
      "--tools",
      "",
    ]);
    expect(calls[0]).toEqual(
      expect.arrayContaining(["--system-prompt", "--strict-mcp-config", "--disable-slash-commands"]),
    );
    expect(calls[0]![1]).toContain("lint (build): fail");
    expect(calls[0]![1]).toContain("do not repeat them");
    expect(r.ok).toBe(true);
    expect(r.findings).toEqual([{ ...finding, files: [] }]);
    expect(r.budget).toMatchObject({ tokens: 40_000, inputTokens: 1000, outputTokens: 200, costUsd: 0.12 });
  });
});
