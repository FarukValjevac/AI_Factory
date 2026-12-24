// Gate self-check: do the project's checks catch real bugs? Plant one known defect at a time in a throwaway copy
// of the committed tree and run the check command; a defect the check still passes is an escape, a gap in the
// tests. No model calls. The defects live in the factory home (selfcheck.yml), never in the project.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, normalize } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { guarded } from "../jobs/guarded.js";

export const DefectSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase letters, digits and dashes"),
  /** Path relative to the project root. */
  file: z
    .string()
    .min(1)
    .refine((f) => !f.startsWith("/") && !normalize(f).startsWith(".."), "a path inside the project"),
  /** Exact text that must occur exactly once in the file. */
  find: z.string().min(1),
  replace: z.string(),
  /** What a user would notice if this bug shipped. */
  why: z.string().min(3),
});

export const SelfcheckSchema = z
  .object({
    /** Shell command that must pass on the clean tree and fail on each defect, e.g. `npm run -s test`. */
    check: z.string().min(1),
    timeout_seconds: z.number().int().positive().default(600),
    /** Folders linked from the project checkout into the copy instead of copied (installed dependencies). */
    link: z.array(z.string().min(1)).default(["node_modules"]),
    defects: z.array(DefectSchema).min(1),
  })
  .superRefine((c, ctx) => {
    const seen = new Set<string>();
    c.defects.forEach((d, i) => {
      if (seen.has(d.id))
        ctx.addIssue({ code: "custom", path: ["defects", i, "id"], message: `duplicate id ${d.id}` });
      seen.add(d.id);
      if (d.find === d.replace) {
        ctx.addIssue({ code: "custom", path: ["defects", i, "replace"], message: "replace equals find" });
      }
    });
  });

export type Selfcheck = z.infer<typeof SelfcheckSchema>;
export type Defect = z.infer<typeof DefectSchema>;

export const selfcheckFile = (home: string) => join(home, "selfcheck.yml");

export function loadSelfcheck(home: string): Selfcheck {
  const file = selfcheckFile(home);
  if (!existsSync(file)) throw new Error(`No ${file}. Add the check command and the defects to plant there.`);
  return SelfcheckSchema.parse(parse(readFileSync(file, "utf8")));
}

export interface CheckRun {
  exitCode: number | null;
  timedOut: boolean;
  ms: number;
  /** Last lines of the output, to see why a check failed. */
  tail: string;
}

export interface DefectResult {
  id: string;
  file: string;
  why: string;
  /** The check went red (non-zero exit or timeout) with the defect planted. */
  caught: boolean;
  run: CheckRun;
}

export interface SelfcheckReport {
  status: "all_caught" | "escapes";
  baseline: CheckRun;
  caught: string[];
  escaped: string[];
  results: DefectResult[];
}

export type RunCheck = (cwd: string, command: string, timeoutMs: number) => CheckRun;

export const runShell: RunCheck = (cwd, command, timeoutMs) => {
  const start = Date.now();
  const r = spawnSync(...guarded("sh", ["-c", command]), {
    cwd,
    timeout: timeoutMs,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: "1" },
  });
  const timedOut = r.error !== undefined && (r.error as NodeJS.ErrnoException).code === "ETIMEDOUT";
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}`.trimEnd().split("\n").slice(-15).join("\n");
  return { exitCode: timedOut ? null : r.status, timedOut, ms: Date.now() - start, tail: output };
};

const occurrences = (text: string, find: string) => text.split(find).length - 1;

/** Every defect must apply cleanly before anything runs: its file exists and the text occurs exactly once. */
export function validateDefects(dir: string, defects: Defect[]): string[] {
  const problems: string[] = [];
  for (const d of defects) {
    const path = join(dir, d.file);
    if (!existsSync(path)) {
      problems.push(`${d.id}: ${d.file} not found`);
      continue;
    }
    const n = occurrences(readFileSync(path, "utf8"), d.find);
    if (n !== 1)
      problems.push(`${d.id}: the find text occurs ${n} times in ${d.file}, expected exactly once`);
  }
  return problems;
}

/** The committed tree of the project at `ref`, in a new temporary folder; dependencies linked, not copied. */
export function copyCommittedTree(
  root: string,
  link: string[],
  ref = "HEAD",
  prefix = "factory-selfcheck-",
): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const r = spawnSync(
    "sh",
    ["-c", 'git -C "$1" archive --format=tar "$3" | tar -x -C "$2"', "sh", root, dir, ref],
    {
      encoding: "utf8",
    },
  );
  if (r.status !== 0) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`Could not copy the committed tree of ${root}: ${r.stderr.trim()}`);
  }
  for (const l of link) {
    if (existsSync(join(root, l)) && !existsSync(join(dir, l))) symlinkSync(join(root, l), join(dir, l));
  }
  return dir;
}

/**
 * Runs the check on `dir` (already a throwaway copy) once clean, then once per defect. Each file is restored
 * after its run, so defects never stack. Throws when the clean check is red or a defect cannot be applied.
 */
export function selfcheckIn(dir: string, cfg: Selfcheck, run: RunCheck = runShell): SelfcheckReport {
  const problems = validateDefects(dir, cfg.defects);
  if (problems.length) throw new Error(`Defects that cannot be planted:\n- ${problems.join("\n- ")}`);
  const timeoutMs = cfg.timeout_seconds * 1000;
  const baseline = run(dir, cfg.check, timeoutMs);
  if (baseline.exitCode !== 0 || baseline.timedOut) {
    throw new Error(
      `The check is red without any defect (${baseline.timedOut ? "timeout" : `exit ${baseline.exitCode}`}), so a red result would prove nothing:\n${baseline.tail}`,
    );
  }
  const results: DefectResult[] = [];
  for (const d of cfg.defects) {
    const path = join(dir, d.file);
    const original = readFileSync(path, "utf8");
    writeFileSync(
      path,
      original.replace(d.find, () => d.replace),
    );
    try {
      const r = run(dir, cfg.check, timeoutMs);
      results.push({ id: d.id, file: d.file, why: d.why, caught: r.timedOut || r.exitCode !== 0, run: r });
    } finally {
      writeFileSync(path, original);
    }
  }
  const caught = results.filter((r) => r.caught).map((r) => r.id);
  const escaped = results.filter((r) => !r.caught).map((r) => r.id);
  return { status: escaped.length ? "escapes" : "all_caught", baseline, caught, escaped, results };
}

/** Self-check of a project: copy, run, always remove the copy. The project checkout is never touched. */
export function selfcheck(root: string, cfg: Selfcheck, run: RunCheck = runShell): SelfcheckReport {
  const dir = copyCommittedTree(root, cfg.link);
  try {
    return selfcheckIn(dir, cfg, run);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
