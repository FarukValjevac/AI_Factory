// Check depth per task (docs/check-depth.md): the Lead records light, normal or deep per task in plan.md's Depth
// column, from the task's risk, and runs only the checks that depth asks for. A task without a valid depth is deep.

/** What the Lead needs to keep small work small (docs/check-depth.md); part of every job's prompt. */
export const EFFORT_RULES = [
  "Match the effort to the task:",
  "- Depth `light` (no reviewer): nothing a user can do changes, or a test would catch any mistake: docs, texts, comments, renames, formatting, tests, config without behaviour. `deep`: sign-in, permissions, money, secrets, personal data, deleting or migrating data, outside input, shell commands, dependencies, public APIs, infrastructure. Everything else `normal`; in doubt the deeper one. An owner's answer that every change is reviewed counts more.",
  "- A request that is one existing issue and fits one pull request needs no story, sub-issue, second task or `spec.md`: the issue is the spec, `plan.md` holds the design line and one row.",
  "- Start from the fetched default branch, not the local copy.",
  "- Before a review: `<cli> gate <job> <task> --dir <the implementer's worktree>` runs the fast checks on the committed work. FAIL goes back to the implementer with that file, no reviewer starts. On PASS give the reviewer the file and say in its message: do not run these checks again, do not look at CI, do not wait for it.",
  "- Long suites (end-to-end, full builds) run once per change, in CI when it covers them. Locally, helpers run the fast checks and only the end-to-end tests of the changed part.",
  "- The reviewer's model follows the depth: `<cli> depth <job>` prints it; pass it as `model`. The review file names the commit it looked at.",
  "- Nobody waits idle for CI: the implementer returns as soon as the pull request is open, the review starts after the gate, and you watch CI meanwhile. Red CI goes back to the implementer.",
  "- At most two full reviews per task. After the second, when no blocker is open and the design stays, the implementer fixes the remaining findings in one go, each with a test that fails without the fix. You check every fix and write `confirm-<task>.md` in the job folder: a line `Commit: <sha>`, a line `Design: unchanged` and a table `| Finding | Fix | Test |`: a row per fix with the finding's location as the review has it, `Criterion …` for a criterion not met, the test in backticks. It counts as the reviewer's approval wherever these instructions ask for one, and `<cli> merge` checks it. A blocker still open or a changed design needs the third review.",
  "- Put everything a helper needs into one message. Every short message to a helper or conversation that already did a lot pays for all of it again.",
  "- Tell every helper its own scratch folder (one per helper, never shared), the path of the project's stack skill and the runtime version the project names (.nvmrc, engines).",
  "- Passing tests do not prove what only a real service or release run can show (a live API, a release or deploy workflow). Prove it before the release where that is free and allowed, such as a trial run of the workflow on a branch. Otherwise leave that criterion open and tell the owner what is unproven and which command proves it.",
  "- Merge only with `<cli> merge <pr> --job <job> --task <task>`: it refuses and says what is missing. Fix that; never work around it. No merge card when decisions.yml or the request already answers it.",
].join("\n");

export const DEPTHS = ["light", "normal", "deep"] as const;
export type Depth = (typeof DEPTHS)[number];

/** Every check a task can get, cheapest first. */
export const CHECKS = ["tests", "lint", "review", "security review", "hidden scenarios"] as const;
export type Check = (typeof CHECKS)[number];

const RUNS: Record<Depth, readonly Check[]> = {
  light: ["tests", "lint"],
  normal: ["tests", "lint", "review"],
  deep: CHECKS,
};

/** The reviewer's model per depth; at light depth a review only happens when the owner wants every change reviewed. */
export const REVIEW_MODEL: Record<Depth, "haiku" | "sonnet" | "opus"> = {
  light: "haiku",
  normal: "sonnet",
  deep: "opus",
};

/** The checks a depth runs and the ones it skips. */
export const checksFor = (d: Depth) => ({
  run: RUNS[d],
  skip: CHECKS.filter((c) => !RUNS[d].includes(c)),
});

export interface TaskDepth {
  task: string;
  depth: Depth;
  /** False when the plan gave no valid depth, so the task falls back to deep. */
  recorded: boolean;
}

/** The cells of a markdown table row; an escaped `|` stays inside its cell. */
export const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());

/** The depth per task from plan.md's task table (the row's `#` and `Depth` columns). */
export function planDepths(plan: string): TaskDepth[] {
  const lines = plan.split("\n").filter((l) => l.trim().startsWith("|"));
  const header = lines.length ? cells(lines[0]!).map((c) => c.toLowerCase()) : [];
  const num = header.indexOf("#");
  const col = header.indexOf("depth");
  if (num < 0) return [];
  return lines
    .slice(1)
    .map(cells)
    .filter((row) => !/^-+$/.test(row[num] ?? "-") && row[num])
    .map((row) => {
      const value = (col < 0 ? "" : (row[col] ?? "")).toLowerCase();
      const recorded = (DEPTHS as readonly string[]).includes(value);
      return { task: row[num]!, depth: recorded ? (value as Depth) : "deep", recorded };
    });
}
