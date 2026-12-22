import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ablationFindings,
  deadCommands,
  duplicateRules,
  expandGlobs,
  knownCommands,
  stalePaths,
  staleStatuses,
} from "./garden.js";

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "garden-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

// A seeded repo: a duplicate rule, a dead command, a stale path and ablation verdicts.
const root = repo({
  "package.json": JSON.stringify({ scripts: { check: "x", factory: "x", eval: "x" } }),
  "scripts/factory.ts": 'switch (c) { case "decide": break; case "coach": break; }',
  "scripts/eval.ts": "const commands: Record<string, () => number> = {\n  run,\n  ablate: ablateCommand,\n};",
  "docs/real.md": "exists",
  "AGENTS.md": [
    "# AGENTS",
    "- Run `npm run check` before every pull request, never open one on red.",
    "- Send cards with `npm run factory -- decide <card.json>` or `node factory/bin/factory.mjs coach`; `npm run eval -- ablate x`.",
    "- Old: `npm run factory -- triage` and `npm run lintall` and `node factory/bin/factory.mjs gone`.",
    "- See `docs/real.md`, `docs/gone.md#Section`, `.factory/jobs/<job>/`, `docs/decisions/` and `evals/results/<run>/`.",
    '- Reply "Fixed: rounding in `src/money.ts:42`, test added".',
  ].join("\n"),
  "factory/golden-examples/review.md": "| blocker | `src/invoices/export.ts:31` | example project |",
  ".claude/agents/implementer.md": [
    "## Must",
    "- Run npm run check before every pull request; never open one on red!",
    "- Return file paths and results, not file contents.",
  ].join("\n"),
  "evals/results/ablations/a-delete/verdict.json": JSON.stringify({
    piece: ".claude/agents/lead.md#Flow",
    verdict: "delete",
    baseline: { mean: 0.9, spread: 0.02 },
    without: { mean: 0.9, spread: 0.01 },
  }),
  "evals/results/ablations/b-keep/verdict.json": JSON.stringify({
    piece: ".claude/agents/reviewer.md",
    verdict: "keep",
    baseline: { mean: 0.9, spread: 0 },
    without: { mean: 0.5, spread: 0 },
  }),
  "evals/results/ablations/c-protected/verdict.json": JSON.stringify({
    piece: ".claude/hooks",
    verdict: "delete",
    baseline: { mean: 0.9, spread: 0 },
    without: { mean: 0.9, spread: 0 },
  }),
});
const files = expandGlobs(root, ["AGENTS.md", ".claude/agents/*.md", "factory/golden-examples/*.md"]);

describe("stalePaths", () => {
  it("reports backticked paths that do not exist, skipping placeholders, run output and golden examples", () => {
    const f = stalePaths(root, files);
    expect(f.map((x) => x.id)).toEqual(["stale:AGENTS.md:5"]);
    expect(f[0]?.summary).toContain("`docs/gone.md`");
  });
});

describe("staleStatuses", () => {
  it("reports 🚧 and Work: lines that link a closed issue, and nothing else", () => {
    const r = repo({
      "docs/a.md": [
        "- Built ✅ ([#1](https://github.com/o/r/issues/1))",
        "- Queue 🚧 ([#2](https://github.com/o/r/issues/2)), workers 🚧 ([#3](https://github.com/o/r/issues/3))",
        "- One machine. Work: [#2](https://github.com/o/r/issues/2).",
      ].join("\n"),
    });
    const f = staleStatuses(r, ["docs/a.md"], new Set([1, 2]));
    expect(f.map((x) => x.id)).toEqual(["status:docs/a.md:2:2", "status:docs/a.md:3:2"]);
  });
});

describe("deadCommands", () => {
  it("reports unknown npm scripts and CLI subcommands", () => {
    const f = deadCommands(root, files, knownCommands(root));
    expect(f.map((x) => x.summary)).toEqual([
      'AGENTS.md:4 documents `npm run factory -- triage`: "factory" has no subcommand "triage"',
      'AGENTS.md:4 documents `npm run lintall`: no npm script "lintall"',
      'AGENTS.md:4 documents `node factory/bin/factory.mjs gone`: the factory CLI has no subcommand "gone"',
    ]);
    expect(new Set(f.map((x) => x.id))).toEqual(new Set(["dead:AGENTS.md:4"]));
  });
});

describe("duplicateRules", () => {
  it("finds the same rule said twice, and only that one", () => {
    const f = duplicateRules(root, files);
    expect(f.map((x) => x.id)).toEqual(["duplicate:.claude/agents/implementer.md:2+AGENTS.md:2"]);
  });
});

describe("ablationFindings", () => {
  it("proposes delete and was-hurting verdicts, never protected pieces", () => {
    const config = { min_effect: 0.05, protected: [".claude/hooks"] };
    const f = ablationFindings(root, config);
    expect(f.map((x) => x.id)).toEqual(["ablation:a-delete"]);
    expect(f[0]?.ref).toBe("evals/results/ablations/a-delete/verdict.json");
    expect(f[0]?.summary).toContain(".claude/agents/lead.md#Flow: delete");
  });
});
