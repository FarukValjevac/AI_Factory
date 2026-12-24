// Moving a project between places, such as a cloud session and a computer: `factory move-out` packs its factory home
// into one file, `factory move-in` puts it in place there. The home works in one place at a time: the one left behind
// carries a note, and the factory starts nothing for the project there until it comes back.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { z } from "zod";
import { home as homePaths } from "./home.js";

/** In every home that moved once: how often, when last, and whether it left here. */
const MoveSchema = z.object({
  /** owner/name on GitHub, else the project's name: the name alone can differ between places. */
  project: z.string(),
  moves: z.number().int().nonnegative(),
  at: z.string(),
  away: z.boolean(),
});
type Move = z.infer<typeof MoveSchema>;

const FILE = "move.json";

function readMove(home: string): Move | undefined {
  const f = join(home, FILE);
  return existsSync(f) ? MoveSchema.parse(JSON.parse(readFileSync(f, "utf8"))) : undefined;
}

const writeMove = (home: string, m: Move) =>
  writeFileSync(join(home, FILE), JSON.stringify(m, undefined, 2) + "\n");

/** Why no work may happen here: the project is worked on somewhere else. */
export function movedAway(home: string): string | undefined {
  const m = readMove(home);
  return m?.away
    ? `${m.project} moved to another place on ${m.at.slice(0, 10)} and is worked on there. To go on here, move it back: factory move-out there, then factory move-in here.`
    : undefined;
}

/** Implementers a session has running: their slots, counted as in .claude/hooks/guard-implementers.mjs. */
export function runningHelpers(home: string, now: Date): number {
  const dir = join(homePaths.state(home), "implementers");
  if (!existsSync(dir)) return 0;
  const limit = (f: string) => (f.startsWith("pending-") ? 5 * 60_000 : 3 * 3600_000);
  return readdirSync(dir).filter((f) => now.getTime() - statSync(join(dir, f)).mtimeMs < limit(f)).length;
}

/** What stays: running state of this machine, and raw output of jobs (large, and full of local paths). */
const STAYS = [
  /^state\/(?!defaults(\/|$))/,
  /^runs\/.*\.log$/,
  /^runs\/preview\.json$/,
  /^runs\/[^/]+\/(attempt-\d+\.jsonl|job\.json|pinned-guards)$/,
];

function tar(args: string[]): string {
  // macOS would add a ._ file with attributes for every file.
  const r = spawnSync("tar", args, {
    encoding: "utf8",
    env: { ...process.env, COPYFILE_DISABLE: "1" },
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`tar failed: ${(r.stderr || String(r.error)).trim()}`);
  return r.stdout;
}

/** A link could point anywhere on the other machine. A home has none; the listing marks them l (or h). */
function refuseLinks(file: string): void {
  const link = tar(["-tvzf", file])
    .split("\n")
    .find((l) => /^[lh]/.test(l));
  if (link)
    throw new Error(
      `the project's home holds a link, which cannot move: ${link.split(/\s+/).slice(-3).join(" ")}`,
    );
}

/** Packs the home into `file` and marks it as moved. The caller checks that nothing runs in it. */
export function moveOut(home: string, project: string, file: string, now: Date): { file: string } {
  const away = movedAway(home);
  if (away) throw new Error(away);
  const target = resolve(file);
  if (existsSync(target)) throw new Error(`${target} exists already`);
  const move = { project, moves: (readMove(home)?.moves ?? 0) + 1, at: now.toISOString() };
  // A filtered copy is packed: the exclude patterns of macOS's tar and GNU tar differ.
  const copy = mkdtempSync(join(tmpdir(), "move-out-"));
  try {
    cpSync(home, copy, {
      recursive: true,
      verbatimSymlinks: true,
      preserveTimestamps: true, // the Coach looks at the last days
      filter: (from) => !STAYS.some((s) => s.test(relative(home, from).replaceAll("\\", "/"))),
    });
    writeMove(copy, { ...move, away: false });
    tar(["-czf", target, "-C", copy, "."]);
    refuseLinks(target);
  } catch (e) {
    rmSync(target, { force: true });
    throw e;
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
  writeMove(home, { ...move, away: true });
  return { file: target };
}

/** Puts a packed home in place of `home`; the one it replaces is kept next to the homes folder. */
export function moveIn(
  home: string,
  project: string,
  file: string,
  now: Date,
  replace = false,
): { home: string; kept?: string } {
  const homes = dirname(home);
  mkdirSync(homes, { recursive: true });
  const spare = join(dirname(homes), "replaced");
  mkdirSync(spare, { recursive: true });
  const fresh = mkdtempSync(join(spare, ".in-"));
  try {
    refuseLinks(resolve(file));
    tar(["-xzf", resolve(file), "-C", fresh]);
    const move = readMove(fresh);
    if (!move || !existsSync(homePaths.activation(fresh)))
      throw new Error(`${file} was not made by factory move-out`);
    if (move.project.toLowerCase() !== project.toLowerCase())
      throw new Error(`${file} holds ${move.project}, this project is ${project}`);
    const here = existsSync(home) ? readMove(home) : undefined;
    if (!replace && here && move.moves <= here.moves)
      throw new Error(
        `${file} is not newer than what is here: use the file of the last move-out in the other place. ` +
          "Only when the other place never took the project over, --replace takes this file back.",
      );
    if (!replace && !here?.away && existsSync(homePaths.activation(home)))
      throw new Error(
        `${home} is in use here and was not moved out. Its notes and settings would be set aside: add --replace if that is right.`,
      );
    let kept: string | undefined;
    if (existsSync(home)) {
      kept = join(spare, `${basename(home)}-${now.toISOString().replace(/\D/g, "")}`);
      renameSync(home, kept);
    }
    try {
      renameSync(fresh, home);
    } catch (e) {
      if (kept) renameSync(kept, home);
      throw e;
    }
    return { home, ...(kept ? { kept } : {}) };
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
}
