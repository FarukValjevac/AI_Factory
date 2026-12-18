// Eval CLI.
//   npm run eval -- validate [task-prefix...]   prove each task: setup applies, hidden tests fail before, reference solution passes
import { rmSync } from "node:fs";
import { join } from "node:path";
import { applySolution, loadTasks, prepareWorkdir, runChecks } from "../src/evals/task.js";

const evalsRoot = join(process.cwd(), "evals");
const [command, ...rest] = process.argv.slice(2);

if (command === "validate") {
  let failures = 0;
  for (const task of loadTasks(evalsRoot, rest)) {
    const before = prepareWorkdir(evalsRoot, task);
    const failsBefore = runChecks(task, before).some((c) => !c.ok);
    rmSync(before, { recursive: true, force: true });

    const after = prepareWorkdir(evalsRoot, task);
    applySolution(evalsRoot, task, after);
    const results = runChecks(task, after);
    const passesAfter = results.every((c) => c.ok);
    rmSync(after, { recursive: true, force: true });

    const ok = failsBefore && passesAfter;
    if (!ok) failures++;
    console.log(
      `${ok ? "ok  " : "FAIL"} ${task.id}  fails-before=${failsBefore} passes-with-solution=${passesAfter}`,
    );
    if (!passesAfter)
      for (const r of results.filter((c) => !c.ok)) console.log(`     ${r.command}\n${r.output}`);
  }
  process.exit(failures ? 1 : 0);
} else {
  console.error("usage: npm run eval -- validate [task-prefix...]");
  process.exit(2);
}
