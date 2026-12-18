// CI gate for a pull request (workflow: factory-gate.yml). Changes to agents, skills or golden examples need
// `Eval:` (a scorecard without regressions, or an ablation verdict) and `Approval:` (the owner's decision log)
// lines in the PR body; any PR that grows the prefix files needs a `Budget:` line. Runs no paid evals.
// Usage: BASE_SHA=<sha> PR_BODY="$(…)" npm run -s gate:pr
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { estimateTokens, loadBudgetConfig } from "../src/context/budgets.js";
import { expandGlobs } from "../src/learning/garden.js";
import { checkGate } from "../src/learning/gate.js";

const root = process.cwd();
const git = (...a: string[]) => {
  const r = spawnSync("git", a, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")} failed: ${r.stderr.trim()}`);
  return r.stdout;
};
const baseSha = process.env.BASE_SHA;
if (!baseSha) {
  console.error("Set BASE_SHA to the pull request's base commit.");
  process.exit(2);
}
// In a pull_request run HEAD is GitHub's test merge (current main + the PR), while BASE_SHA can be an older main.
// Compare with the merge's first parent, so changes that reached main meanwhile are not counted as this PR's.
const parents = git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ");
const base = (parents.length === 3 && parents[1]) || baseSha;
const tokens = async (texts: string[]) =>
  (await Promise.all(texts.map(estimateTokens))).reduce((s, t) => s + t.tokens, 0);

const patterns = loadBudgetConfig(root).prefix_files;
const baseFiles = git("ls-tree", "-r", "--name-only", base)
  .split("\n")
  .filter((f) => f && patterns.some((p) => matchesGlob(f, p)));
const result = checkGate({
  changed: git("diff", "--name-only", `${base}...HEAD`).split("\n").filter(Boolean),
  body: process.env.PR_BODY ?? "",
  read: (p) => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : undefined),
  prefixTokens: {
    base: await tokens(baseFiles.map((f) => git("show", `${base}:${f}`))),
    head: await tokens(expandGlobs(root, patterns).map((f) => readFileSync(join(root, f), "utf8"))),
  },
});
if (result.gated.length) console.log(`Gated files:\n${result.gated.map((f) => `  ${f}`).join("\n")}`);
for (const e of result.errors) console.error(`::error title=Factory gate::${e}`);
if (result.errors.length) process.exit(1);
console.log("Factory gate ok.");
