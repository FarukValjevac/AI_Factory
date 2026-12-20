// Hidden acceptance: scenarios written from the product description, which the building roles never see. They live
// outside the project and outside the factory home (which jobs can read), in the holdout folder that
// .claude/hooks/guard-holdout.mjs fences off. After a job, `factory acceptance` copies the job's committed result to
// a throwaway folder, adds the scenarios whose `touches` match the changed files, runs them and reports only a
// verdict per scenario. The full output stays in the holdout folder as evidence. No model calls.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, normalize, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { isInside } from "../projects/home.js";
import { copyCommittedTree, runShell, type RunCheck } from "../selfcheck/selfcheck.js";

/** Where every project's hidden scenarios live: FACTORY_HOLDOUTS, else ~/.local/share/ai-factory/holdout. */
export function holdoutBase(env: NodeJS.ProcessEnv = process.env): string {
  return env.FACTORY_HOLDOUTS
    ? resolve(env.FACTORY_HOLDOUTS)
    : join(homedir(), ".local", "share", "ai-factory", "holdout");
}

export const holdoutDir = (project: string, env: NodeJS.ProcessEnv = process.env) =>
  join(holdoutBase(env), project);

const relativePath = z
  .string()
  .min(1)
  .refine((f) => !f.startsWith("/") && !normalize(f).startsWith(".."), "a relative path that stays inside");

export const ScenarioSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase letters, digits and dashes"),
  /** The intent in one line, safe to show: what the owner expects, not how it is tested. */
  why: z.string().min(3),
  /** Globs of project paths; the scenario runs when a changed file matches one. */
  touches: z.array(z.string().min(1)).min(1),
  /** Holdout file → where it goes in the copy. The target must not exist in the project. */
  files: z.record(relativePath, relativePath),
  command: z.string().min(1),
  timeout_seconds: z.number().int().positive().default(600),
});

export const AcceptanceSchema = z
  .object({
    link: z.array(z.string().min(1)).default(["node_modules"]),
    scenarios: z.array(ScenarioSchema).min(1),
  })
  .superRefine((c, ctx) => {
    const seen = new Set<string>();
    c.scenarios.forEach((s, i) => {
      if (seen.has(s.id))
        ctx.addIssue({ code: "custom", path: ["scenarios", i, "id"], message: `duplicate id ${s.id}` });
      seen.add(s.id);
    });
  });

export type Acceptance = z.infer<typeof AcceptanceSchema>;
export type Scenario = z.infer<typeof ScenarioSchema>;

export function loadAcceptance(dir: string): Acceptance {
  const file = join(dir, "scenarios.yml");
  if (!existsSync(file))
    throw new Error(`No ${file}. Write the hidden scenarios there (see the usage guide).`);
  return AcceptanceSchema.parse(parse(readFileSync(file, "utf8")));
}

/** A glob as a RegExp: `**` any depth, `*` and `?` within one path segment. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === "*" && glob[i + 1] === "*") {
      const slash = glob[i + 2] === "/";
      re += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

export function selectScenarios(scenarios: Scenario[], changed: string[]): Scenario[] {
  return scenarios.filter((s) => s.touches.some((t) => changed.some((f) => globToRegExp(t).test(f))));
}

const SAFE_REF = /^[\w][\w./~^-]*$/;

/** Files that differ between `base` and `ref` (three-dot: what `ref` added since it branched). */
export function changedFiles(root: string, base: string, ref: string): string[] {
  for (const r of [base, ref]) if (!SAFE_REF.test(r)) throw new Error(`Not a git ref: ${r}`);
  const out = spawnSync("git", ["-C", root, "diff", "--name-only", `${base}...${ref}`], { encoding: "utf8" });
  if (out.status !== 0) throw new Error(`git diff ${base}...${ref} failed: ${out.stderr.trim()}`);
  return out.stdout.split("\n").filter(Boolean);
}

export interface ScenarioResult {
  id: string;
  why: string;
  passed: boolean;
  timedOut: boolean;
  ms: number;
}

export interface AcceptanceReport {
  /** none: no scenario touches the change. */
  status: "pass" | "fail" | "none";
  ref: string;
  changed: number;
  ran: ScenarioResult[];
  skipped: string[];
  /** Folder with the full output per scenario, inside the holdout (never shown to building roles). */
  evidence?: string;
}

export interface AcceptanceOptions {
  ref: string;
  /** Changed project paths; ignored when `all` is set. */
  changed: string[];
  all?: boolean;
  run?: RunCheck;
  now?: Date;
}

/** Runs the selected hidden scenarios against a throwaway copy of `ref`; the project checkout is never touched. */
export function runAcceptance(
  root: string,
  holdout: string,
  cfg: Acceptance,
  o: AcceptanceOptions,
): AcceptanceReport {
  if (!SAFE_REF.test(o.ref)) throw new Error(`Not a git ref: ${o.ref}`);
  const chosen = o.all ? cfg.scenarios : selectScenarios(cfg.scenarios, o.changed);
  const skipped = cfg.scenarios.filter((s) => !chosen.includes(s)).map((s) => s.id);
  if (!chosen.length) return { status: "none", ref: o.ref, changed: o.changed.length, ran: [], skipped };

  for (const s of chosen) {
    for (const src of Object.keys(s.files)) {
      if (!existsSync(join(holdout, src))) throw new Error(`${s.id}: holdout file ${src} not found`);
    }
  }
  const stamp = (o.now ?? new Date()).toISOString().replace(/[:.]/g, "-");
  const evidence = join(holdout, "runs", `${stamp}-${o.ref.replace(/[^\w.-]/g, "_")}`);
  mkdirSync(evidence, { recursive: true });
  const run = o.run ?? runShell;
  const ran: ScenarioResult[] = [];
  const copy = copyCommittedTree(root, cfg.link, o.ref, "factory-acceptance-");
  try {
    for (const s of chosen) {
      const placed: string[] = [];
      try {
        for (const [src, dest] of Object.entries(s.files)) {
          const target = join(copy, dest);
          if (!isInside(copy, target)) throw new Error(`${s.id}: ${dest} leaves the copy`);
          if (existsSync(target)) throw new Error(`${s.id}: ${dest} already exists in the project`);
          mkdirSync(dirname(target), { recursive: true });
          copyFileSync(join(holdout, src), target);
          placed.push(target);
        }
        const r = run(copy, s.command, s.timeout_seconds * 1000);
        const passed = r.exitCode === 0 && !r.timedOut;
        writeFileSync(
          join(evidence, `${s.id}.log`),
          `$ ${s.command}\nexit ${r.exitCode}${r.timedOut ? " (timeout)" : ""}, ${r.ms} ms\n\n${r.tail}\n`,
        );
        ran.push({ id: s.id, why: s.why, passed, timedOut: r.timedOut, ms: r.ms });
      } finally {
        for (const p of placed) rmSync(p, { force: true });
      }
    }
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
  const report: AcceptanceReport = {
    status: ran.every((r) => r.passed) ? "pass" : "fail",
    ref: o.ref,
    changed: o.changed.length,
    ran,
    skipped,
    evidence,
  };
  writeFileSync(join(evidence, "verdict.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}
