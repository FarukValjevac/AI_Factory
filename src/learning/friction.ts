// What held the factory up in a project, so that it can improve itself (#481). Guards, the gate, the merge step and the
// command line leave notes in the project's home: kind, time and version, nothing of the project. What repeats becomes
// a finding, written from the fixed texts below, and with the owner's consent an issue in the factory's repository.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { home as homePaths } from "../projects/home.js";
import { FACTORY_VERSION } from "../version.js";

export const FACTORY_REPO = "FarukValjevac/AI_Factory";
export const FINDING_LABEL = "from-use";
export const MAX_PER_WEEK = 3;
const DAY = 86_400_000;
/** Notes older than this no longer count. */
const WINDOW_DAYS = 28;

/** The kinds the code notes by itself. `times`: how often within the window makes it a finding. */
const PROBLEMS = {
  guard_refused: {
    times: 10,
    title: (what: string) => `The guard ${what} refuses very often`,
    text: "Either agents keep trying something they are not told about, or the guard refuses commands that are fine.",
  },
  guard_crashed: {
    times: 1,
    title: (what: string) => `The guard ${what} crashes`,
    text: "A guard that crashes does not block anything.",
  },
  command_crashed: {
    times: 1,
    title: (what: string) => `The command ${what} crashes`,
    text: "It ended with a programming error instead of a message.",
  },
  gate_second_run: {
    times: 3,
    title: () => "Checks fail in the gate and pass when they run again",
    text: "The first run was lost time. Checks may disturb each other, or something keeps the machine busy.",
  },
  gate_slow: {
    times: 3,
    title: () => "The gate takes more than 10 minutes",
    text: "Every task waits for it at least once.",
  },
  review_rounds: {
    times: 2,
    title: () => "Tasks need three or more review rounds",
    text: "The plan, the instructions or the first build miss something that the reviewer finds each time.",
  },
} as const;
export type ProblemKind = keyof typeof PROBLEMS;

export interface Note {
  at: string;
  /** `own`: a note in the Lead's words, which never leaves the home by itself. */
  kind: ProblemKind | "own";
  /** Which guard or command. */
  what?: string;
  version?: string;
  text?: string;
}

export interface Finding {
  id: string;
  title: string;
  body: string;
}

interface Handled {
  id: string;
  at: string;
  /** The issue's number; without one the finding was dropped. */
  issue?: number;
}

const notesFile = (home: string) => join(homePaths.state(home), "friction.jsonl");
const handledFile = (home: string) => join(homePaths.state(home), "findings.json");

/** Adds a note; without a factory home there is nowhere to keep it. Never throws. */
export function addNote(home: string, note: Omit<Note, "at" | "version">, now = new Date()): void {
  if (!existsSync(homePaths.activation(home))) return;
  try {
    mkdirSync(homePaths.state(home), { recursive: true });
    const line: Note = { at: now.toISOString(), ...note, version: FACTORY_VERSION };
    appendFileSync(notesFile(home), JSON.stringify(line) + "\n");
  } catch {
    // a note is never worth a failure
  }
}

/** The notes that still count; a line cut off by a crash is left out. */
export function readNotes(home: string, now: Date): Note[] {
  if (!existsSync(notesFile(home))) return [];
  return readFileSync(notesFile(home), "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        const note = JSON.parse(line) as Note;
        return now.getTime() - Date.parse(note.at) < WINDOW_DAYS * DAY ? [note] : [];
      } catch {
        return [];
      }
    });
}

const readHandled = (home: string): Handled[] =>
  existsSync(handledFile(home)) ? (JSON.parse(readFileSync(handledFile(home), "utf8")) as Handled[]) : [];

/** Remembers that a finding became an issue, or was dropped: only notes after this count for it again. */
export function markHandled(home: string, id: string, issue: number | undefined, now: Date): void {
  mkdirSync(homePaths.state(home), { recursive: true });
  const all = [...readHandled(home), { id, at: now.toISOString(), ...(issue ? { issue } : {}) }];
  writeFileSync(handledFile(home), JSON.stringify(all, undefined, 2) + "\n");
}

/** How many more findings may become issues in these seven days. */
export function leftThisWeek(home: string, now: Date): number {
  const recent = readHandled(home).filter((h) => h.issue && now.getTime() - Date.parse(h.at) < 7 * DAY);
  return Math.max(0, MAX_PER_WEEK - recent.length);
}

/** What repeated often enough since it was last handled, as an issue without anything of the project in it. */
export function dueFindings(home: string, now: Date): Finding[] {
  const handled = readHandled(home);
  const groups = new Map<string, Note[]>();
  for (const note of readNotes(home, now)) {
    if (!(note.kind in PROBLEMS)) continue;
    // Names of guards and commands only: anything else in the file did not come from the code.
    if (note.what !== undefined && !/^[a-z][a-z-]{1,30}$/.test(note.what)) continue;
    const id = [note.kind, note.what].filter(Boolean).join(":");
    if (handled.some((h) => h.id === id && h.at >= note.at)) continue;
    groups.set(id, [...(groups.get(id) ?? []), note]);
  }
  return [...groups].flatMap(([id, notes]) => {
    const problem = PROBLEMS[notes[0]!.kind as ProblemKind];
    if (notes.length < problem.times) return [];
    const versions = [...new Set(notes.map((n) => n.version).filter((v) => /^\d+\.\d+\.\d+$/.test(v ?? "")))];
    const seen = `Noted ${notes.length} time(s) in one project within ${WINDOW_DAYS} days${versions.length ? `, with version ${versions.join(", ")}` : ""}.`;
    return [{ id, title: problem.title(notes[0]!.what ?? ""), body: `${problem.text}\n\n${seen}` }];
  });
}

/** The Lead's own notes that are not handled yet. */
export function ownNotes(home: string, now: Date): { id: string; text: string }[] {
  const handled = new Set(readHandled(home).map((h) => h.id));
  return readNotes(home, now)
    .filter((n) => n.kind === "own" && n.text)
    .map((n) => ({ id: `own:${Date.parse(n.at)}`, text: n.text! }))
    .filter((n) => !handled.has(n.id));
}

export const issueBody = (f: Finding): string =>
  `${f.body.trim()}\n\n` +
  "A fix that changes guards, permissions, decision rules or agents needs the owner's approval.\n" +
  // Finds the open issue of the same problem; one in own words has no other of its kind.
  (f.id.startsWith("own") ? "" : `\nFinding: ${f.id}\n`);

/** The open issue that already reports this finding. */
export const reported = (id: string, issues: { number: number; body: string | null }[]): number | undefined =>
  issues.find((i) => i.body?.split(/\r?\n/).includes(`Finding: ${id}`))?.number;

const LEAKS: [string, RegExp][] = [
  ["an e-mail address", /[\w.+-]+@[\w-]+\.\w/],
  ["a link or web address", /\bhttps?:|\bwww\.|\b[\w-]+\.(?:com|net|org|io|dev|app|ai|at|de|eu)\b/i],
  ["an IP address", /\b\d{1,3}(?:\.\d{1,3}){3}\b/],
  ["a path", /(?:^|[\s"'`(=])(?:~|\.{1,2})?\/[\w.-]+\/|\b[A-Za-z]:\\/],
  ["something like a key", /\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{24,}|\b(?:sk|ghp|gho|xox[a-z])[-_]\w+/],
];

/** Account and folder names that say nothing about anybody. */
const COMMON = new Set(["root", "user", "users", "home", "ubuntu", "runner", "node", "claude", "app"]);

/**
 * Why this text may not become public: private words (names of projects, repositories, people) or something that looks
 * like an address, a path or a key. Strict on purpose: a finding kept back costs less than a detail that got out.
 */
export function privateDetails(text: string, words: string[]): string[] {
  const own = new RegExp(FACTORY_REPO, "gi");
  const rest = text.replace(own, "");
  const found = LEAKS.filter(([, pattern]) => pattern.test(rest)).map(([what]) => what);
  const plain = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  const all = ` ${plain(rest)} `;
  const factory = plain(FACTORY_REPO.split("/")[1]!); // the factory itself is no secret here
  const names = [...new Set(words.map(plain))].filter(
    (w) => w && w !== factory && !COMMON.has(w) && all.includes(` ${w} `),
  );
  return [...found, ...(names.length ? [`a name from your projects (${names.join(", ")})`] : [])];
}
