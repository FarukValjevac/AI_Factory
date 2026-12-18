// Fails when a context file exceeds its token budget, a role has too many must-dos, or a file in the
// cached prompt prefix holds volatile content (dates, times, ids, command output).
// Usage: npm run context:check [-- --verbose]
import { checkBudgets, loadBudgetConfig } from "../src/context/budgets.js";
import { makeTokenCounter } from "../src/context/count-tokens.js";
import { checkPrefixFiles } from "../src/context/volatile.js";

const root = process.cwd();
const verbose = process.argv.includes("--verbose");
const config = loadBudgetConfig(root);
const { reports, violations } = await checkBudgets(root, config, makeTokenCounter());
const prefix = checkPrefixFiles(root, config.prefix_files);
for (const h of prefix.hits) {
  console.error(
    `::error file=${h.file},line=${h.line}::${h.file}:${h.line} has volatile content (${h.rule}: "${h.text}"). ` +
      "It changes the cached prefix on every run; put it in the task message instead (docs/context-and-caching.md).",
  );
}

if (verbose || violations.length === 0) {
  for (const r of reports) {
    console.log(
      `${r.tokens <= r.limit ? "ok  " : "OVER"} ${r.file}: ${r.tokens}/${r.limit} tokens${r.exact ? "" : " (est.)"}`,
    );
  }
}
for (const v of violations) {
  const what = v.kind === "tokens" ? "tokens" : "must-do instructions";
  console.error(
    `::error file=${v.file}::${v.file} has ${v.actual} ${what}, budget is ${v.limit}${v.exact ? "" : " (estimated)"}`,
  );
}
if (prefix.hits.length > 0 && violations.length === 0) process.exit(1);
if (violations.length > 0) {
  console.error(
    `\n${violations.length} budget violation(s). Trim the file, move details into a skill, or justify a higher budget in the PR.`,
  );
  process.exit(1);
}
if (prefix.hits.length > 0) process.exit(1);
console.log(`\nContext budgets ok (${reports.length} files). Prefix stable (${prefix.files} files).`);
