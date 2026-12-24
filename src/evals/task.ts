import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { guarded } from "../jobs/guarded.js";

export const TaskSchema = z.object({
  id: z.string().regex(/^[a-z][0-9]{2}-[a-z0-9-]+$/),
  category: z.enum(["bug", "feature", "refactor", "security"]),
  title: z.string().min(1),
  /** A fixture under evals/fixtures, or `repo` for a task cut from a real project's history (local sets only). */
  fixture: z.string().min(1).optional(),
  repo: z
    .object({
      /** The project checkout on this machine. */
      path: z.string().min(1),
      /** The commit the task starts from (the parent of the original change). */
      base: z.string().regex(/^[0-9a-f]{7,40}$/),
      /** The original change: its non-test files are the reference solution. */
      solution: z.string().regex(/^[0-9a-f]{7,40}$/),
      /** Installed dependency folders linked from the checkout (monorepos: one per workspace). */
      link: z.array(z.string().min(1)).default(["node_modules"]),
    })
    .optional(),
  prompt: z.string().min(1),
  budget_usd: z.number().positive(),
  protected: z.boolean().optional(),
  setup: z.array(z.object({ file: z.string(), find: z.string().min(1), replace: z.string() })).optional(),
  add_files: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
  hidden_tests: z.string().min(1).optional(),
  /** Hidden test files (paths in the project), stored under the task's hidden/ folder and copied in after the run. */
  hidden_files: z.array(z.string().min(1)).optional(),
  checks: z.array(z.string().min(1)).min(1),
});
export type Task = z.infer<typeof TaskSchema> & { dir: string };

function checkTask(task: z.infer<typeof TaskSchema>, id: string): void {
  if (!task.fixture === !task.repo) throw new Error(`task ${id}: give either fixture or repo`);
  if (!task.hidden_tests === !task.hidden_files?.length)
    throw new Error(`task ${id}: give either hidden_tests or hidden_files`);
}

/** The evals folder: the repo's evals/, or a local set outside the repository (FACTORY_EVALS). */
export function evalsRootFrom(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  return env.FACTORY_EVALS ? resolve(env.FACTORY_EVALS) : join(cwd, "evals");
}

export interface CheckResult {
  command: string;
  ok: boolean;
  output: string;
}

export function loadTasks(evalsRoot: string, filter?: string[]): Task[] {
  const dir = join(evalsRoot, "tasks");
  return readdirSync(dir)
    .filter((id) => existsSync(join(dir, id, "task.yml")))
    .filter((id) => !filter?.length || filter.some((f) => id.startsWith(f)))
    .sort()
    .map((id) => {
      const task = TaskSchema.parse(parse(readFileSync(join(dir, id, "task.yml"), "utf8")));
      if (task.id !== id) throw new Error(`task ${id}: id field is ${task.id}`);
      checkTask(task, id);
      // Tasks cut from a real project stay on this machine: never inside a git repository (the factory's included).
      if (task.repo && insideGitRepo(evalsRoot))
        throw new Error(
          `task ${id}: tasks from a project's history belong in a local set outside any repository (FACTORY_EVALS)`,
        );
      return { ...task, dir: join(dir, id) };
    });
}

function replaceOnce(path: string, find: string, replace: string): void {
  const text = readFileSync(path, "utf8");
  const count = text.split(find).length - 1;
  if (count !== 1) throw new Error(`setup: expected "${find.slice(0, 60)}" once in ${path}, found ${count}`);
  writeFileSync(
    path,
    text.replace(find, () => replace),
  );
}

/** Installs the fixture's dependencies once; workdirs symlink to them. */
export function ensureFixtureDeps(evalsRoot: string, fixture: string): string {
  const root = join(evalsRoot, "fixtures", fixture);
  if (!existsSync(join(root, "node_modules")))
    execFileSync("npm", ["ci", "--silent"], { cwd: root, stdio: "ignore" });
  return root;
}

export interface PrepareOptions {
  /** Factory files (.claude, factory/) to copy in, as an installed factory would have them. */
  factoryRoot?: string;
  /** Paths (relative to the factory root) to leave out, for ablation. */
  exclude?: string[];
  /** Runs on the workdir before the baseline commit (ablation edits sections here). */
  beforeCommit?: (work: string) => void;
}

/**
 * Creates an isolated git repo outside any other project (so no parent CLAUDE.md leaks in):
 * fixture + task setup (+ factory files), committed as the baseline.
 */
export function prepareWorkdir(evalsRoot: string, task: Task, opts: PrepareOptions = {}): string {
  const work = mkdtempSync(join(tmpdir(), `factory-eval-${task.id}-`));
  if (task.repo) {
    // The project as it was before the original change, without its history; installed dependencies linked in.
    execFileSync("sh", [
      "-c",
      `git -C "$1" archive "$2" | tar -x -C "$3"`,
      "sh",
      task.repo.path,
      task.repo.base,
      work,
    ]);
    for (const l of task.repo.link)
      if (existsSync(join(task.repo.path, l))) symlinkSync(join(task.repo.path, l), join(work, l), "dir");
  } else {
    const fixture = ensureFixtureDeps(evalsRoot, task.fixture as string);
    cpSync(fixture, work, { recursive: true, filter: (src) => !src.includes("node_modules") });
    symlinkSync(join(fixture, "node_modules"), join(work, "node_modules"), "dir");
  }
  for (const s of task.setup ?? []) replaceOnce(join(work, s.file), s.find, s.replace);
  for (const f of task.add_files ?? []) {
    mkdirSync(dirname(join(work, f.to)), { recursive: true });
    cpSync(join(task.dir, f.from), join(work, f.to));
  }
  if (opts.factoryRoot) {
    const exclude = (opts.exclude ?? []).map((e) => join(opts.factoryRoot as string, e));
    for (const part of [".claude", "factory"]) {
      cpSync(join(opts.factoryRoot, part), join(work, part), {
        recursive: true,
        filter: (src) => !exclude.some((e) => src === e || src.startsWith(`${e}/`)),
      });
    }
  }
  opts.beforeCommit?.(work);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: work, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("-c", "user.email=eval@factory", "-c", "user.name=eval", "commit", "-q", "-m", "baseline");
  return work;
}

/** Applies the reference solution: `solution/` files, or for bug tasks the fixture's original files. */
export function applySolution(evalsRoot: string, task: Task, work: string): void {
  if (task.repo) {
    // The original change without its test files (those are the hidden tests).
    const hidden = new Set(task.hidden_files ?? []);
    const changed = execFileSync(
      "git",
      ["-C", task.repo.path, "diff", "--name-only", task.repo.base, task.repo.solution],
      {
        encoding: "utf8",
      },
    )
      .split("\n")
      .filter((f) => f && !hidden.has(f));
    const patch = execFileSync("git", [
      "-C",
      task.repo.path,
      "diff",
      "--binary",
      task.repo.base,
      task.repo.solution,
      "--",
      ...changed,
    ]);
    execFileSync("git", ["apply", "-"], { cwd: work, input: patch });
    return;
  }
  const sol = join(task.dir, "solution");
  if (existsSync(sol)) {
    cpSync(sol, work, { recursive: true });
    return;
  }
  if (!task.setup?.length) throw new Error(`task ${task.id} has no solution/ and no setup to undo`);
  const fixture = join(evalsRoot, "fixtures", task.fixture as string);
  for (const s of task.setup) cpSync(join(fixture, s.file), join(work, s.file));
}

/** Copies the hidden tests in (after the agent is done) and runs every check. */
export function runChecks(task: Task, work: string): CheckResult[] {
  if (task.hidden_files?.length) {
    // The original change's own tests, at their place in the project (they replace whatever the agent wrote there).
    for (const f of task.hidden_files) {
      mkdirSync(dirname(join(work, f)), { recursive: true });
      cpSync(join(task.dir, "hidden", f), join(work, f));
    }
  } else {
    const hidden = join(work, "src", "__eval__", `${task.id}.hidden.test.ts`);
    mkdirSync(dirname(hidden), { recursive: true });
    writeFileSync(hidden, task.hidden_tests as string);
  }
  return task.checks.map((command) => {
    const r = spawnSync(...guarded("sh", ["-c", command]), { cwd: work, encoding: "utf8", timeout: 300_000 });
    const output = `${r.stdout ?? ""}${r.stderr ?? ""}`.split("\n").slice(-40).join("\n");
    return { command, ok: r.status === 0, output };
  });
}

/** Is `dir` inside a git work tree? */
export function insideGitRepo(dir: string): boolean {
  return (
    spawnSync("git", ["-C", dir, "rev-parse", "--is-inside-work-tree"], {
      encoding: "utf8",
    }).stdout.trim() === "true"
  );
}
