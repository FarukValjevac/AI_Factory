// Delegate vs Claude on the sample inputs (#223), side by side in one markdown report. Paid: every sample is one
// `factory delegate` call (OpenRouter, FACTORY_OPENROUTER_API_KEY) and one `claude -p` call (your Claude login).
//   npm run delegate:compare -- [--samples evals/delegate-samples] [--out <report.md>] [--claude-model <model>]
// Default report: evals/results/delegate-compare/<date>.md.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parseClaudeOutput } from "../src/evals/run.js";
import { compareAll, compareReport, loadSamples, type Runner, SAMPLE_KINDS } from "../src/models/compare.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  options: {
    samples: { type: "string", default: join(root, "evals", "delegate-samples") },
    out: { type: "string" },
    "claude-model": { type: "string" },
  },
});
const date = new Date().toISOString().slice(0, 10);
const out = resolve(values.out ?? join(root, "evals", "results", "delegate-compare", `${date}.md`));

const delegate: Runner = (s) => {
  const start = Date.now();
  const cli = join(root, "factory", "bin", "factory.mjs");
  const r = spawnSync(process.execPath, [cli, "delegate", "summaries", "--task", SAMPLE_KINDS[s.kind].task], {
    cwd: root,
    input: s.prompt,
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `exit ${r.status}`);
  const m = /^delegate: (\S+) · .* · \$([\d.]+)$/m.exec(r.stderr);
  return Promise.resolve({
    text: r.stdout,
    model: m?.[1] ?? "?",
    costUsd: Number(m?.[2] ?? 0),
    ms: Date.now() - start,
  });
};

// An empty folder, so Claude gets the prompt alone and not this repository's context.
const bare = mkdtempSync(join(tmpdir(), "delegate-compare-"));
const claude: Runner = (s) => {
  const start = Date.now();
  const model = values["claude-model"];
  const args = ["-p", s.prompt, "--output-format", "json", "--no-session-persistence"];
  const r = spawnSync("claude", model ? [...args, "--model", model] : args, {
    cwd: bare,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const u = parseClaudeOutput(r.stdout ?? "");
  if (!u.ok) throw new Error(`claude: ${u.subtype} ${(r.stderr ?? "").trim().slice(0, 200)}`.trim());
  let used: string | undefined;
  try {
    used = Object.keys((JSON.parse(r.stdout) as { modelUsage?: object }).modelUsage ?? {})[0];
  } catch {
    // the model stays unnamed
  }
  return Promise.resolve({
    text: u.summary,
    model: used ?? model ?? "claude",
    costUsd: u.costUsd,
    ms: Date.now() - start,
  });
};

const samples = loadSamples(values.samples);
const rows = await compareAll(samples, delegate, claude);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, compareReport(rows, date) + "\n");
const failed = rows.filter((r) => r.delegate.error || r.claude.error).length;
console.log(`${samples.length} samples compared, ${failed} with a failed call: ${out}`);
if (failed) process.exitCode = 1;
