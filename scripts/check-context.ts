// Fails when a context file exceeds its token budget or a role has too many must-dos.
// Usage: npm run context:check [-- --verbose]
import { checkBudgets, loadBudgetConfig } from "../src/context/budgets.js";
import { makeTokenCounter } from "../src/context/count-tokens.js";

const root = process.cwd();
const verbose = process.argv.includes("--verbose");
const { reports, violations } = await checkBudgets(root, loadBudgetConfig(root), makeTokenCounter());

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
if (violations.length > 0) {
  console.error(
    `\n${violations.length} budget violation(s). Trim the file, move details into a skill, or justify a higher budget in the PR.`,
  );
  process.exit(1);
}
console.log(`\nContext budgets ok (${reports.length} files).`);
