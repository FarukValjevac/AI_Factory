// Check depth per task (docs/check-depth.md): the Lead records light, normal or deep per task in plan.md's Depth
// column, from the task's risk, and runs only the checks that depth asks for. A task without a valid depth is deep.

/** What the Lead needs to keep small work small (docs/check-depth.md); part of every job's prompt. */
export const EFFORT_RULES = [
  "Match the effort to the task:",
  "- Depth `light` (no reviewer): nothing a user can do changes, or a test would catch any mistake: docs, texts, comments, renames, formatting, tests, config without behaviour. `deep`: sign-in, permissions, money, secrets, personal data, deleting or migrating data, outside input, shell commands, dependencies, public APIs, infrastructure. Everything else `normal`; in doubt the deeper one. An owner's answer that every change is reviewed counts more.",
  "- A request that is one existing issue and fits one pull request needs no story, sub-issue or second task.",
  "- Start from the fetched default branch, not the local copy.",
  "- Long suites (end-to-end, full builds) run once per change: in CI when it covers them, else by the implementer. Tell the reviewer the result and where it is; the reviewer repeats only what looks doubtful.",
  "- Merging follows decisions.yml and the request: no merge card when they already answer it.",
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

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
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
