// Moving a project between places, such as a cloud session and a computer: `factory move-out` packs its factory home
// into one file, `factory move-in` puts it in place there. The home works in one place at a time: the one left behind
// carries a note, and the factory starts nothing for the project there until it comes back.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { z } from "zod";
import { home as homePaths } from "./home.js";

/** In every home that moved once: how often, when last, and whether it left here. */
const MoveSchema = z.object({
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

/** Why no work may start here: the project is worked on somewhere else. */
export function movedAway(home: string): string | undefined {
  const m = readMove(home);
  return m?.away
    ? `${m.project} moved to another place on ${m.at.slice(0, 10)} and is worked on there. To go on here, move it back: factory move-out there, then factory move-in here.`
    : undefined;
}

/** What stays: raw streams of jobs (large, and full of local paths) and what only a running job here needs. */
const STAYS = ["./state", "./runs/*/attempt-*.jsonl"];

function tar(args: string[]): string {
  // macOS would add a ._ file with attributes for every file.
  const r = spawnSync("tar", args, { encoding: "utf8", env: { ...process.env, COPYFILE_DISABLE: "1" } });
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

/** Packs the home into `file` and marks it as moved. */
export function moveOut(home: string, project: string, file: string, now: Date): { file: string } {
  const away = movedAway(home);
  if (away) throw new Error(away);
  const target = resolve(file);
  if (existsSync(target)) throw new Error(`${target} exists already`);
  const before = readMove(home);
  const move = { project, moves: (before?.moves ?? 0) + 1, at: now.toISOString() };
  // The packed copy is the one in use from here on, so it is packed before the note is set.
  writeMove(home, { ...move, away: false });
  try {
    tar(["-czf", target, ...STAYS.map((s) => `--exclude=${s}`), "-C", home, "."]);
    refuseLinks(target);
  } catch (e) {
    rmSync(target, { force: true });
    if (before) writeMove(home, before);
    else rmSync(join(home, FILE));
    throw e;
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
    if (move.project !== project)
      throw new Error(`${file} holds ${move.project}, this project is ${project}`);
    const here = existsSync(home) ? readMove(home) : undefined;
    if (here && move.moves < here.moves)
      throw new Error(`${file} is older than what is here: use the file of the last move-out`);
    if (existsSync(homePaths.activation(home)) && !here?.away && !replace)
      throw new Error(
        `${home} is in use here and was not moved out. Its notes and settings would be set aside: add --replace if that is right.`,
      );
    let kept: string | undefined;
    if (existsSync(home)) {
      kept = join(spare, `${basename(home)}-${now.toISOString().replace(/\D/g, "").slice(0, 14)}`);
      renameSync(home, kept);
    }
    renameSync(fresh, home);
    return { home, ...(kept ? { kept } : {}) };
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
}
