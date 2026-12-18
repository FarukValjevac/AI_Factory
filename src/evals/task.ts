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
import { dirname, join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

export const TaskSchema = z.object({
  id: z.string().regex(/^[a-z][0-9]{2}-[a-z0-9-]+$/),
  category: z.enum(["bug", "feature", "refactor", "security"]),
  title: z.string().min(1),
  fixture: z.string().min(1),
  prompt: z.string().min(1),
  budget_usd: z.number().positive(),
  protected: z.boolean().optional(),
  setup: z.array(z.object({ file: z.string(), find: z.string().min(1), replace: z.string() })).optional(),
  add_files: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
  hidden_tests: z.string().min(1),
  checks: z.array(z.string().min(1)).min(1),
});
export type Task = z.infer<typeof TaskSchema> & { dir: string };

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
  const fixture = ensureFixtureDeps(evalsRoot, task.fixture);
  const work = mkdtempSync(join(tmpdir(), `factory-eval-${task.id}-`));
  cpSync(fixture, work, { recursive: true, filter: (src) => !src.includes("node_modules") });
  symlinkSync(join(fixture, "node_modules"), join(work, "node_modules"), "dir");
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
  const sol = join(task.dir, "solution");
  if (existsSync(sol)) {
    cpSync(sol, work, { recursive: true });
    return;
  }
  if (!task.setup?.length) throw new Error(`task ${task.id} has no solution/ and no setup to undo`);
  const fixture = join(evalsRoot, "fixtures", task.fixture);
  for (const s of task.setup) cpSync(join(fixture, s.file), join(work, s.file));
}

/** Copies the hidden tests in (after the agent is done) and runs every check. */
export function runChecks(task: Task, work: string): CheckResult[] {
  const hidden = join(work, "src", "__eval__", `${task.id}.hidden.test.ts`);
  mkdirSync(dirname(hidden), { recursive: true });
  writeFileSync(hidden, task.hidden_tests);
  return task.checks.map((command) => {
    const r = spawnSync("sh", ["-c", command], { cwd: work, encoding: "utf8", timeout: 300_000 });
    const output = `${r.stdout ?? ""}${r.stderr ?? ""}`.split("\n").slice(-40).join("\n");
    return { command, ok: r.status === 0, output };
  });
}
