// What held the factory up in a project, so that it can improve itself (#481). Guards, the gate, the merge step and the
// command line leave notes in the project's home: kind, time and version, nothing of the project. What repeats becomes
// a finding, written from the fixed texts below, and with the owner's consent an issue in the factory's repository.
import { createHash } from "node:crypto";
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
  merge_refused: {
    times: 10,
    title: () => "The merge step refuses very often",
    text: "It is called too early, or it asks for something that the instructions do not mention.",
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

function readHandled(home: string): Handled[] {
  try {
    const all: unknown = JSON.parse(readFileSync(handledFile(home), "utf8"));
    return Array.isArray(all) ? (all as Handled[]) : [];
  } catch {
    return []; // none yet, or damaged: the issues on GitHub still show what was published
  }
}

/** Remembers that a finding became an issue, or was dropped: only notes after this count for it again. */
export function markHandled(home: string, id: string, issue: number | undefined, now: Date): void {
  mkdirSync(homePaths.state(home), { recursive: true });
  const all = [...readHandled(home), { id, at: now.toISOString(), ...(issue ? { issue } : {}) }];
  writeFileSync(handledFile(home), JSON.stringify(all, undefined, 2) + "\n");
}

/** How many more findings of this project may become issues in these seven days. */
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
    const name = note.kind.startsWith("guard_") ? /^guard-[a-z]{1,20}$/ : /^[a-z][a-z-]{1,20}$/;
    if (note.what !== undefined && !name.test(note.what)) continue;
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

/** In every issue made here; it also finds them again, since GitHub drops labels from people without write access. */
const MARK = "A fix that changes guards, permissions, decision rules or agents needs the owner's approval.";

export const issueBody = (f: Finding): string =>
  `${f.body.trim()}\n\n${MARK}\n` +
  // Finds the open issue of the same problem; one in own words has no other of its kind.
  (f.id.startsWith("own:") ? "" : `\nFinding: ${f.id}\n`);

/** Stands for exactly this text: the owner's yes counts for nothing else. */
export const approvalCode = (f: Finding): string =>
  createHash("sha256")
    .update(`${f.title}\n${issueBody(f)}`)
    .digest("hex")
    .slice(0, 12);

export interface KnownIssue {
  number: number;
  body: string | null;
  created_at?: string;
}

/** The open issue that already reports this finding. */
export const reported = (id: string, open: KnownIssue[]): number | undefined =>
  open.find((i) => i.body?.split(/\r?\n/).includes(`Finding: ${id}`))?.number;

/** How many findings became issues in these seven days, from all projects together. */
export const madeThisWeek = (issues: KnownIssue[], now: Date): number =>
  issues.filter((i) => i.body?.includes(MARK) && now.getTime() - Date.parse(i.created_at ?? "") < 7 * DAY)
    .length;

const FILE_ENDINGS = "mjs|cjs|js|ts|tsx|json|jsonl|yml|yaml|md|sh|db|log|txt|toml|lock|html|css";
const LEAKS: [string, RegExp][] = [
  ["an e-mail address", /[\w.+-]+@[\w-]+/],
  // Any dotted name that is neither a file (`gate.ts`) nor a version.
  [
    "a link or web address",
    new RegExp(
      `https?:|localhost|\\b(?!e\\.g\\b|i\\.e\\b)[\\w-]+(?:\\.[\\w-]+)*\\.(?!(?:${FILE_ENDINGS})\\b)[a-z]{1,}\\b`,
      "i",
    ),
  ],
  ["another repository", /[\w.-]+\/[\w.-]+#\d/],
  ["an IP address", /\b\d{1,3}(?:\.\d{1,3}){3}\b|\b[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){2,}/i],
  ["a path outside the repository", /~\/|\$\{?[A-Z_]{3,}|(?<![\w.-])\/[\w.-]+\/|\b[A-Za-z]:\\/],
  [
    "something like a key",
    /\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{24,}|\b(?=\w*\d)(?=\w*[A-Z])\w{14,}|\b(?:sk|ghp|gho|xox[a-z])[-_]\w|(?:passw(?:or)?d|secret|token|key)\s*[=:]\s*\S/i,
  ],
];

/**
 * A bug of the factory's own command. A wrong flag, a file that does not fit or no network are none: those carry a code
 * or a cause.
 */
export const isBug = (e: Error): boolean =>
  /^(Type|Reference|Range)Error$/.test(e.name) && !("code" in e) && !e.cause;

/** Account and folder names that say nothing about anybody. */
const COMMON = new Set(["root", "user", "users", "home", "ubuntu", "runner", "node", "claude", "app"]);

/** Words in repository names that say nothing about anybody. */
const PARTS = new Set(
  "api app apps web website site shop frontend backend client server mobile ios android admin docs infra core lib cli service data test tests repo project".split(
    " ",
  ),
);

/**
 * Why this text may not become public: private words (names of projects, repositories, people) or something that looks
 * like an address, a path or a key. Strict on purpose: a finding kept back costs less than a detail that got out.
 */
export function privateDetails(text: string, words: string[]): string[] {
  const rest = text.replace(new RegExp(FACTORY_REPO, "gi"), "");
  const found = LEAKS.filter(([, pattern]) => pattern.test(rest)).map(([what]) => what);
  // `blue-shop-api` is also Blue Shop, blueshop and blue_shops; a short name counts only as a word of its own.
  const parts = (s: string) =>
    s
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
  const all = parts(rest).join("");
  const spaced = ` ${parts(rest).join(" ")} `;
  const factory = parts(FACTORY_REPO.split("/")[1]!).join(""); // the factory itself is no secret here
  const forms = words.flatMap((word) => {
    const p = parts(word);
    // `acme-api` is Acme: without what only says which part of a product it is.
    const name = p.filter((w) => !PARTS.has(w));
    return p.length > 2 ? [p, p.slice(0, 2), name] : [p, name];
  });
  const names = [
    ...new Set(
      forms
        .filter((p) => {
          const w = p.join("");
          if (!w || w === factory || COMMON.has(w)) return false;
          return w.length > 3
            ? all.includes(w)
            : spaced.includes(` ${w} `) || spaced.includes(` ${p.join(" ")} `);
        })
        .map((p) => p.join("")),
    ),
  ];
  return [...found, ...(names.length ? [`a name from your projects (${names.join(", ")})`] : [])];
}
