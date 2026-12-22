// The factory's state in one SQLite database (node:sqlite, no dependency): the job queue, finished jobs with their
// cost, and the owner's decisions, for every project. Today's files in each factory home (runs/ledger.jsonl, the
// decision log) are imported idempotently by importHome, so the database can be rebuilt from them at any time.
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { home as homePaths } from "../projects/home.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY,
  project TEXT NOT NULL,
  repo TEXT NOT NULL,
  issue INTEGER NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  worker TEXT,
  enqueued_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  cost_usd REAL,
  ledger_line INTEGER,
  UNIQUE (project, ledger_line)
);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs (status, priority);
CREATE TABLE IF NOT EXISTS decisions (
  project TEXT NOT NULL,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  event TEXT,
  outcome TEXT,
  at TEXT,
  PRIMARY KEY (project, number)
);`;

/** Opens (and creates) the state database. */
export function openState(file: string): DatabaseSync {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  return db;
}

/** Imports a home's ledger (finished jobs and their cost) and decision log; returns how many rows were new. */
export function importHome(
  db: DatabaseSync,
  project: string,
  repo: string,
  home: string,
): { jobs: number; decisions: number } {
  let jobs = 0;
  let decisions = 0;
  const ledger = join(homePaths.runs(home), "ledger.jsonl");
  if (existsSync(ledger)) {
    const add = db.prepare(
      `INSERT OR IGNORE INTO jobs (project, repo, issue, status, enqueued_at, finished_at, cost_usd, ledger_line)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    readFileSync(ledger, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (!line.trim()) return;
        const e = JSON.parse(line) as { day: string; issue: number; costUsd: number; status: string };
        jobs += Number(add.run(project, repo, e.issue, e.status, e.day, e.day, e.costUsd, i + 1).changes);
      });
  }
  const log = homePaths.decisionLog(home);
  if (existsSync(log)) {
    const add = db.prepare(
      "INSERT OR IGNORE INTO decisions (project, number, title, event, outcome, at) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const f of readdirSync(log).filter((f) => /^\d{4}-.*\.md$/.test(f))) {
      const text = readFileSync(join(log, f), "utf8");
      const field = (k: string) => new RegExp(`^- ${k}: (.*)$`, "m").exec(text)?.[1]?.replace(/`/g, "");
      const title = /^# \d+: (.*)$/m.exec(text)?.[1] ?? f.slice(5, -3);
      decisions += Number(
        add.run(
          project,
          Number(f.slice(0, 4)),
          title,
          field("Event") ?? null,
          field("Outcome") ?? null,
          field("At") ?? null,
        ).changes,
      );
    }
  }
  return { jobs, decisions };
}

/** Per project: jobs by status, total cost and decisions; the data for a cross-project dashboard. */
export function summary(db: DatabaseSync): Record<string, unknown>[] {
  return db
    .prepare(
      `SELECT p.project,
         (SELECT count(*) FROM jobs j WHERE j.project = p.project AND j.status = 'queued') AS queued,
         (SELECT count(*) FROM jobs j WHERE j.project = p.project AND j.status = 'running') AS running,
         (SELECT count(*) FROM jobs j WHERE j.project = p.project AND j.status NOT IN ('queued', 'running')) AS finished,
         (SELECT round(coalesce(sum(cost_usd), 0), 2) FROM jobs j WHERE j.project = p.project) AS cost_usd,
         (SELECT count(*) FROM decisions d WHERE d.project = p.project) AS decisions
       FROM (SELECT project FROM jobs UNION SELECT project FROM decisions) p ORDER BY p.project`,
    )
    .all() as Record<string, unknown>[];
}

/** A consistent copy of the live database (safe while jobs write to it). */
export function backupState(db: DatabaseSync, to: string): void {
  if (existsSync(to)) throw new Error(`${to} exists: pick a new file for the backup`);
  mkdirSync(dirname(to), { recursive: true });
  db.prepare("VACUUM INTO ?").run(to);
}
