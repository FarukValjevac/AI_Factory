// The watchdog: a non-AI observer of every registered project's jobs, run by the Telegram hub every 5 minutes.
// It only reads (homes, run logs, `gh pr list`) and never writes to a project. Each finding is one deduplicated
// Telegram alert and, when it needs a steering decision, one `WAKE <project> <kind> <detail>` line on the hub's
// stdout, so a steering session wakes on events instead of polling. The checks are pure functions over parsed data.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { linkRefs } from "../decisions/card.js";
import { home as homePaths } from "../projects/home.js";
import { findCacheBreaks, parseStream, type CallUsage } from "../usage/stream.js";

export const WATCH_EVERY_MS = 5 * 60_000;
/** A running job whose log has not grown for this long is stuck (unless it waits for the owner). */
export const STUCK_MS = 20 * 60_000;
/** A loop: the same tool call (name and input) at least LOOP_REPEATS times among the last LOOP_WINDOW calls. */
export const LOOP_WINDOW = 40;
export const LOOP_REPEATS = 5;
/** Spend alert: this share of the job's cap. */
export const CAP_SHARE = 0.8;
/** A decision card unanswered for this long gets one reminder. */
export const QUESTION_MS = 60 * 60_000;

/** Written by the job runner in its run directory while the job runs; removed when it ends. */
export const RUN_MARKER = "job.json";

export interface RunMarker {
  pid: number;
  issue: number;
  startedAt: string;
  /** The most the job may spend: min(job cap, what is left of the daily cap) when it started. */
  capUsd: number;
  attempt: number;
}

export type FindingKind = "stuck" | "died" | "loop" | "cap" | "cache" | "question" | "collision" | "finished";

export interface Finding {
  project: string;
  kind: FindingKind;
  /** Dedup key: the same key is alerted once. */
  key: string;
  /** One line for the WAKE line. */
  detail: string;
  /** Telegram HTML. */
  text: string;
  /** Needs a steering decision: print a WAKE line. */
  wake: boolean;
  /** Tell the owner on Telegram (false when the job already tells them itself). */
  telegram: boolean;
}

/** A job seen in a project's runs/: what the checks need. */
export interface Job {
  project: string;
  repo: string;
  runDir: string;
  marker: RunMarker;
  /** The marker's process still runs. */
  alive: boolean;
  /** Last growth of the run log (mtime of the newest attempt log, else of the marker). */
  lastActivity: Date;
  /** Spend so far over all attempts of this run. */
  spentUsd: number;
  /** Tool calls of the current attempt, as `name input` strings, in order. */
  toolCalls: string[];
  /** API calls of the current attempt (for cache breaks). */
  calls: CallUsage[];
}

export interface LogScan {
  toolCalls: string[];
  calls: CallUsage[];
  /** Claude Code's total when the attempt has ended, else the sum of the per-call estimates. */
  costUsd: number;
  ended: boolean;
}

/** Reads a claude stream-json log, complete or still being written (a cut-off last line is skipped). */
export function scanLog(text: string): LogScan {
  const seen = new Set<string>();
  const toolCalls: string[] = [];
  for (const line of text.split("\n")) {
    let e: {
      type?: string;
      message?: { content?: { type?: string; id?: string; name?: string; input?: unknown }[] };
    };
    try {
      e = JSON.parse(line) as typeof e;
    } catch {
      continue;
    }
    if (e.type !== "assistant") continue;
    for (const b of e.message?.content ?? []) {
      if (b.type !== "tool_use" || !b.id || seen.has(b.id)) continue;
      seen.add(b.id);
      toolCalls.push(`${b.name ?? "?"} ${JSON.stringify(b.input ?? {})}`);
    }
  }
  const { calls, result } = parseStream(text);
  const total = typeof result?.total_cost_usd === "number" ? result.total_cost_usd : undefined;
  return {
    toolCalls,
    calls,
    costUsd: total ?? calls.reduce((s, c) => s + c.costUsd, 0),
    ended: result !== undefined,
  };
}

const ref = (j: Pick<Job, "repo" | "marker">) => `${j.repo}#${j.marker.issue}`;
const mins = (ms: number) => Math.max(0, Math.round(ms / 60_000));
const usd = (n: number) => `$${n.toFixed(2)}`;

export function checkStuck(job: Job, now: Date, waitingForOwner: boolean): Finding | undefined {
  if (!job.alive || waitingForOwner) return undefined;
  const idle = now.getTime() - job.lastActivity.getTime();
  if (idle < STUCK_MS) return undefined;
  return {
    project: job.project,
    kind: "stuck",
    key: `${job.runDir}|stuck|${job.lastActivity.toISOString()}`,
    detail: `${ref(job)} no log activity for ${mins(idle)} min`,
    text: `🧊 ${job.project}: job ${ref(job)} shows no activity for ${mins(idle)} min.`,
    wake: true,
    telegram: true,
  };
}

/** The job's marker is still there but its process is gone: it stopped without finishing. */
export function checkDied(job: Job): Finding | undefined {
  if (job.alive) return undefined;
  return {
    project: job.project,
    kind: "died",
    key: `${job.runDir}|died`,
    detail: `${ref(job)} process gone without finishing`,
    text: `💀 ${job.project}: job ${ref(job)} stopped without finishing (its process is gone). Spent ${usd(job.spentUsd)}.`,
    wake: true,
    telegram: true,
  };
}

export function checkLoop(job: Job, window = LOOP_WINDOW, repeats = LOOP_REPEATS): Finding | undefined {
  if (!job.alive) return undefined;
  const tail = job.toolCalls.slice(-window);
  const counts = new Map<string, number>();
  for (const c of tail) counts.set(c, (counts.get(c) ?? 0) + 1);
  const [call, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  if (n < repeats) return undefined;
  const short = call.length > 80 ? `${call.slice(0, 77)}...` : call;
  return {
    project: job.project,
    kind: "loop",
    key: `${job.runDir}|loop|${call}`,
    detail: `${ref(job)} repeated ${n}x: ${short.replace(/\s+/g, " ")}`,
    text: `🔁 ${job.project}: job ${ref(job)} may be looping: the same call ${n} times in its last ${tail.length}: ${short}`,
    wake: true,
    telegram: true,
  };
}

export function checkCap(job: Job, share = CAP_SHARE): Finding | undefined {
  if (!job.alive || job.marker.capUsd <= 0 || job.spentUsd < job.marker.capUsd * share) return undefined;
  const pct = Math.round((job.spentUsd / job.marker.capUsd) * 100);
  return {
    project: job.project,
    kind: "cap",
    key: `${job.runDir}|cap`,
    detail: `${ref(job)} spent ${usd(job.spentUsd)} of ${usd(job.marker.capUsd)} (${pct}%)`,
    text: `💸 ${job.project}: job ${ref(job)} has spent ${usd(job.spentUsd)} of its ${usd(job.marker.capUsd)} cap (${pct}%).`,
    wake: true,
    telegram: true,
  };
}

export function checkCache(job: Job): Finding[] {
  if (!job.alive) return [];
  return findCacheBreaks(job.calls).map((agent) => ({
    project: job.project,
    kind: "cache" as const,
    key: `${job.runDir}|cache|${agent}`,
    detail: `${ref(job)} ${agent} stopped reading the cache`,
    text: `🧯 ${job.project}: job ${ref(job)}: ${agent} pays cache writes without cache reads (cache break). Costs climb until it is fixed.`,
    wake: false,
    telegram: true,
  }));
}

export interface OpenQuestion {
  /** File name in state/questions/. */
  id: string;
  title: string;
  at: string;
  pid: number;
}

export function checkQuestions(project: string, questions: OpenQuestion[], now: Date): Finding[] {
  return questions
    .filter((q) => now.getTime() - Date.parse(q.at) >= QUESTION_MS)
    .map((q) => ({
      project,
      kind: "question" as const,
      key: `${project}|question|${q.id}`,
      detail: q.title,
      text: `❓ ${project}: “${q.title}” waits for your answer for ${mins(now.getTime() - Date.parse(q.at))} min.`,
      wake: false,
      telegram: true,
    }));
}

export interface OpenPull {
  number: number;
  baseRefName: string;
  files: { path: string }[];
}

/**
 * Open pull requests into the default branch that change the same files: one finding per group of pull requests,
 * naming the files they share. Task pull requests into a job's own integration branch overlap each other and the
 * job's pull request by design (the job merges them in turn), so only pull requests into the default branch count.
 */
export function checkCollisions(
  project: string,
  repo: string,
  pulls: OpenPull[],
  defaultBranch: string,
): Finding[] {
  const byFile = new Map<string, number[]>();
  for (const p of [...pulls].sort((a, b) => a.number - b.number))
    if (p.baseRefName === defaultBranch)
      for (const f of new Set(p.files.map((x) => x.path)))
        byFile.set(f, [...(byFile.get(f) ?? []), p.number]);
  const groups = new Map<string, string[]>();
  for (const [k, prs] of byFile) {
    if (prs.length < 2) continue;
    const g = prs.join(",");
    groups.set(g, [...(groups.get(g) ?? []), k]);
  }
  return [...groups].map(([g, files]) => {
    const refs = g.split(",").map((n) => `${repo}#${n}`);
    const who = refs.length === 2 ? refs.join(" and ") : `${refs.slice(0, -1).join(", ")} and ${refs.at(-1)}`;
    const list = files.slice(0, 3).join(", ") + (files.length > 3 ? ` +${files.length - 3}` : "");
    return {
      project,
      kind: "collision" as const,
      key: `${repo}|collision|${g}`,
      detail: `${who} change ${list}`,
      text: `⚔️ ${project}: ${who} ${refs.length === 2 ? "both" : "all"} change ${list}.`,
      wake: true,
      telegram: true,
    };
  });
}

export interface LedgerLine {
  issue: number;
  costUsd: number;
  status: string;
}

/**
 * Jobs that ended since the last look: ledger lines after `seen`. The job tells the owner itself, so this only
 * wakes the steering session. The first look at a project only records where the ledger stands.
 */
export function checkFinished(
  project: string,
  repo: string,
  ledger: LedgerLine[],
  seen: number | undefined,
): { findings: Finding[]; seen: number } {
  if (seen === undefined) return { findings: [], seen: ledger.length };
  const findings = ledger.slice(seen).map((e, k) => ({
    project,
    kind: "finished" as const,
    key: `${project}|finished|${seen + k}`,
    detail: `${repo}#${e.issue} ${e.status} ${usd(e.costUsd)}`,
    text:
      `🏁 ${project}: job ${repo}#${e.issue} ended: ${e.status}` +
      `${e.status === "incomplete" ? " (no final pull request, work may be unfinished)" : ""}, ${usd(e.costUsd)}.`,
    wake: true,
    telegram: false,
  }));
  return { findings, seen: ledger.length };
}

export interface WatchState {
  alerted: string[];
  /** Ledger lines already seen, per project. */
  ledger: Record<string, number>;
}

const stateFile = (spool: string) => join(spool, "watchdog.json");

export function loadWatchState(spool: string): WatchState {
  try {
    const s = JSON.parse(readFileSync(stateFile(spool), "utf8")) as Partial<WatchState>;
    return { alerted: s.alerted ?? [], ledger: s.ledger ?? {} };
  } catch {
    return { alerted: [], ledger: {} };
  }
}

export function saveWatchState(spool: string, s: WatchState): void {
  const keep = { ...s, alerted: s.alerted.slice(-1000) };
  writeFileSync(stateFile(spool), JSON.stringify(keep) + "\n", { mode: 0o600 });
}

/** Findings not alerted before; records them in the state. */
export function freshFindings(findings: Finding[], state: WatchState): Finding[] {
  const done = new Set(state.alerted);
  const fresh: Finding[] = [];
  for (const f of findings) {
    if (done.has(f.key)) continue;
    done.add(f.key);
    fresh.push(f);
  }
  state.alerted.push(...fresh.map((f) => f.key));
  return fresh;
}

export const wakeLine = (f: Finding) => `WAKE ${f.project} ${f.kind} ${f.detail.replace(/\s+/g, " ")}`;

export const findingHtml = (f: Finding) => linkRefs(f.text);

/** The /jobs answer: running jobs with project, issue, minutes running and spend so far. */
export function jobsText(jobs: Job[], now: Date): string {
  const running = jobs.filter((j) => j.alive);
  if (!running.length) return "No job running.";
  return running
    .map(
      (j) =>
        `• ${j.project} · ${ref(j)} · ${mins(now.getTime() - Date.parse(j.marker.startedAt))} min · ` +
        `${usd(j.spentUsd)} of ${usd(j.marker.capUsd)} · attempt ${j.marker.attempt} · ` +
        `last activity ${mins(now.getTime() - j.lastActivity.getTime())} min ago`,
    )
    .map((l) => linkRefs(l))
    .join("\n");
}

// --- Reading the homes (no writes) -----------------------------------------------------------------------------

export const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Jobs with a run marker in a home's runs/ (running, or stopped without cleaning up). */
export function readJobs(home: string, project: string, repo: string, alive = isAlive): Job[] {
  const runs = homePaths.runs(home);
  if (!existsSync(runs)) return [];
  const jobs: Job[] = [];
  for (const d of readdirSync(runs)) {
    const runDir = join(runs, d);
    const markerFile = join(runDir, RUN_MARKER);
    if (!existsSync(markerFile)) continue;
    let marker: RunMarker;
    try {
      marker = JSON.parse(readFileSync(markerFile, "utf8")) as RunMarker;
    } catch {
      continue;
    }
    let lastActivity = statSync(markerFile).mtime;
    let spentUsd = 0;
    let current: LogScan = { toolCalls: [], calls: [], costUsd: 0, ended: false };
    for (let n = 1; n <= marker.attempt; n++) {
      const f = join(runDir, `attempt-${n}.jsonl`);
      if (!existsSync(f)) continue;
      const m = statSync(f).mtime;
      if (m > lastActivity) lastActivity = m;
      const scan = scanLog(readFileSync(f, "utf8"));
      spentUsd += scan.costUsd;
      if (n === marker.attempt) current = scan;
    }
    jobs.push({
      project,
      repo,
      runDir,
      marker,
      alive: alive(marker.pid),
      lastActivity,
      spentUsd,
      toolCalls: current.toolCalls,
      calls: current.calls,
    });
  }
  return jobs;
}

// Open decision cards: `factory decide` writes one file per card into the home's state/questions/ while it waits.
const questionsDir = (home: string) => join(homePaths.state(home), "questions");

export function openQuestion(home: string, title: string, now: Date, pid = process.pid): string {
  mkdirSync(questionsDir(home), { recursive: true });
  const f = join(questionsDir(home), `${pid}-${now.getTime()}.json`);
  writeFileSync(f, JSON.stringify({ title, at: now.toISOString(), pid }) + "\n");
  return f;
}

export function closeQuestion(file: string): void {
  rmSync(file, { force: true });
}

/** Questions still waiting (their `decide` process runs). */
export function readQuestions(home: string, alive = isAlive): OpenQuestion[] {
  const dir = questionsDir(home);
  if (!existsSync(dir)) return [];
  const out: OpenQuestion[] = [];
  for (const id of readdirSync(dir)) {
    try {
      const q = JSON.parse(readFileSync(join(dir, id), "utf8")) as Omit<OpenQuestion, "id">;
      if (alive(q.pid)) out.push({ id, ...q });
    } catch {
      // a half-written file: next round
    }
  }
  return out;
}

export interface WatchProject {
  name: string;
  repo: string;
  home: string;
  /** Look for colliding pull requests (projects being worked on). */
  collisions: boolean;
}

export interface WatchDeps {
  now: Date;
  alive?: (pid: number) => boolean;
  /** Open pull requests with base branch and files (`gh pr list`); undefined when GitHub cannot be read. */
  openPulls: (repo: string) => OpenPull[] | undefined;
  /** The repository's default branch; undefined when GitHub cannot be read (no collision check that round). */
  defaultBranch: (repo: string) => string | undefined;
}

/** One watchdog round over every project. Updates `state.ledger`; dedup is the caller's (freshFindings). */
export function watch(projects: WatchProject[], state: WatchState, deps: WatchDeps): Finding[] {
  const findings: Finding[] = [];
  for (const p of projects) {
    if (!existsSync(p.home)) continue;
    const questions = readQuestions(p.home, deps.alive);
    for (const job of readJobs(p.home, p.name, p.repo, deps.alive)) {
      const f = [
        checkDied(job),
        checkStuck(job, deps.now, questions.length > 0),
        checkLoop(job),
        checkCap(job),
        ...checkCache(job),
      ];
      findings.push(...f.filter((x): x is Finding => x !== undefined));
    }
    findings.push(...checkQuestions(p.name, questions, deps.now));
    const ledgerFile = join(homePaths.runs(p.home), "ledger.jsonl");
    const ledger = existsSync(ledgerFile)
      ? readFileSync(ledgerFile, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l) as LedgerLine)
      : [];
    const fin = checkFinished(p.name, p.repo, ledger, state.ledger[p.name]);
    state.ledger[p.name] = fin.seen;
    findings.push(...fin.findings);
    if (p.collisions) {
      const base = deps.defaultBranch(p.repo);
      if (base) findings.push(...checkCollisions(p.name, p.repo, deps.openPulls(p.repo) ?? [], base));
    }
  }
  return findings;
}
