// The project register: every project the factory works on, with its state. The file holds what only the
// owner knows (status, milestone); live numbers come from each project's job ledger and from GitHub.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseDocument, YAMLMap, YAMLSeq } from "yaml";
import { z } from "zod";
import { readLedger, type JobStatus } from "../jobs/job.js";
import { homesBase } from "./home.js";

export const STATUSES = ["planned", "in_progress", "paused", "done"] as const;

const ProjectSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/i, "name: letters, digits, . _ - only"),
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, "repo must be owner/name"),
  /** Local checkout, absolute or relative to the register file. */
  path: z.string().optional(),
  status: z.enum(STATUSES),
  milestone: z.string().optional(),
  started: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "started must be YYYY-MM-DD"),
});
export type Project = z.infer<typeof ProjectSchema>;

const RegisterSchema = z.object({ projects: z.array(ProjectSchema).default([]) });

const HEADER =
  "# Every project the factory works on. `factory projects` adds live numbers (jobs, cost, last result,\n" +
  "# open issues and pull requests). Status: planned | in_progress | paused | done.\n";

export function loadRegister(file: string): Project[] {
  if (!existsSync(file)) return [];
  const parsed = RegisterSchema.safeParse(parseDocument(readFileSync(file, "utf8")).toJS() ?? {});
  if (!parsed.success)
    throw new Error(
      `${file}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  const names = parsed.data.projects.map((p) => p.name);
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) throw new Error(`${file}: project ${dup} is listed twice`);
  return parsed.data.projects;
}

/** Adds a project. Refuses a name or repo that is already registered. Keeps the file's comments. */
export function addProject(file: string, project: Project): void {
  const p = ProjectSchema.parse(project);
  const existing = loadRegister(file);
  const clash = existing.find((e) => e.name === p.name || e.repo.toLowerCase() === p.repo.toLowerCase());
  if (clash) throw new Error(`${clash.repo} is already registered as ${clash.name}`);
  const doc = parseDocument(existsSync(file) ? readFileSync(file, "utf8") : `${HEADER}projects: []\n`);
  let seq = doc.get("projects");
  if (!(seq instanceof YAMLSeq)) {
    seq = new YAMLSeq();
    doc.set("projects", seq);
  }
  const clean = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));
  (seq as YAMLSeq).flow = false;
  (seq as YAMLSeq).add(doc.createNode(clean));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, doc.toString());
}

/** Changes status and/or milestone of one project. Keeps the file's comments. */
export function setProject(
  file: string,
  name: string,
  change: { status?: string; milestone?: string },
): Project {
  const index = loadRegister(file).findIndex((p) => p.name === name);
  if (index < 0) throw new Error(`no project named ${name} in ${file}`);
  if (change.status !== undefined && !(STATUSES as readonly string[]).includes(change.status))
    throw new Error(`status must be one of ${STATUSES.join(", ")}`);
  const doc = parseDocument(readFileSync(file, "utf8"));
  const node = (doc.get("projects") as YAMLSeq).items[index] as YAMLMap;
  if (change.status !== undefined) node.set("status", change.status);
  if (change.milestone !== undefined) node.set("milestone", change.milestone);
  writeFileSync(file, doc.toString());
  return loadRegister(file)[index]!;
}

export interface JobStats {
  jobs: number;
  costUsd: number;
  last?: { day: string; issue: number; status: JobStatus };
}

/** Jobs, API-equivalent cost and the last result from the ledger in the project's home; undefined without a home. */
export function jobStats(project: Project, env: NodeJS.ProcessEnv = process.env): JobStats | undefined {
  const home = join(homesBase(env), project.name);
  if (!existsSync(home)) return undefined;
  const ledger = readLedger(home);
  const last = ledger.at(-1);
  return {
    jobs: ledger.length,
    costUsd: ledger.reduce((s, e) => s + e.costUsd, 0),
    last: last && { day: last.day, issue: last.issue, status: last.status },
  };
}

/** The register file: FACTORY_REGISTER if set, else projects.yml next to the homes, so a plugin update keeps it. */
export function registerFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.FACTORY_REGISTER ? resolve(env.FACTORY_REGISTER) : join(dirname(homesBase(env)), "projects.yml");
}
