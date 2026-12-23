// Weekly self-improvement on the owner's machine: the Agent Coach and then the Context Gardener, with the local
// Claude Code login, so no repository secret is needed (#48). No timer: when the factory starts in any project and the
// last run is a week old, it starts in the background. A machine that was off, or a Node.js update, loses no run.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const DAY_MS = 86_400_000;

/** FACTORY_WEEKLY_DIR, else ~/.local/state/ai-factory/weekly: the checkout to improve, one file per run, the log. */
export function weeklyDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.FACTORY_WEEKLY_DIR || join(homedir(), ".local", "state", "ai-factory", "weekly");
}

export const weeklyLog = (dir: string) => join(dir, "weekly.log");
const checkoutFile = (dir: string) => join(dir, "checkout");
export const weeklyCli = (checkout: string) => join(checkout, "factory", "bin", "factory.mjs");

/** Turns the weekly run on for this factory checkout, or off without one. */
export function setWeeklyCheckout(dir: string, checkout: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(checkoutFile(dir), checkout);
}

export interface WeeklyState {
  /** The factory checkout the Coach and Gardener improve; undefined: the weekly run is off. */
  checkout?: string;
  /** The checkout is gone or has no CLI: nothing can start. */
  missing: boolean;
  /** Day of the last start (YYYY-MM-DD). */
  lastRun?: string;
  /** Whole days since then. */
  daysSince?: number;
}

export function weeklyState(dir: string, now: Date): WeeklyState {
  const checkout = existsSync(checkoutFile(dir)) ? readFileSync(checkoutFile(dir), "utf8").trim() : "";
  const lastRun = existsSync(dir)
    ? readdirSync(dir)
        .flatMap((f) => /^started-(\d{4}-\d{2}-\d{2})$/.exec(f)?.[1] ?? [])
        .sort()
        .at(-1)
    : undefined;
  return {
    ...(checkout ? { checkout } : {}),
    missing: checkout !== "" && !existsSync(weeklyCli(checkout)),
    ...(lastRun ? { lastRun, daysSince: Math.floor((now.getTime() - Date.parse(lastRun)) / DAY_MS) } : {}),
  };
}

/**
 * The run to start now, if one is due. It counts as started from here on: the day's file can be created only once, so
 * two sessions that start together get one run. `days`: how far back the Coach looks, at most four weeks.
 */
export function claimWeeklyRun(dir: string, now: Date): { checkout: string; days: number } | undefined {
  const { checkout, missing, daysSince = 7 } = weeklyState(dir, now);
  if (!checkout || missing || daysSince < 7) return undefined;
  try {
    writeFileSync(join(dir, `started-${now.toISOString().slice(0, 10)}`), "", { flag: "wx" });
  } catch {
    return undefined;
  }
  return { checkout, days: Math.min(daysSince, 28) };
}

const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Exit code of a weekly run that failed and has told the owner so itself. */
export const REPORTED_FAILURE = 3;

/** The shell command of one weekly run: Coach, then Gardener. One that breaks off without a word is reported. */
export function weeklyCommand(node: string, checkout: string, days: number, log: string): string {
  const cli = `${sh(node)} ${sh(weeklyCli(checkout))} --project ${sh(checkout)}`;
  const run = (cmd: string, args = "") =>
    `echo "== $(date -u +%FT%TZ) ${cmd}"; ${cli} ${cmd}${args}; c=$?; ` +
    `[ $c = 0 ] || [ $c = ${REPORTED_FAILURE} ] || ` +
    `${cli} notify job_stopped "The weekly ${cmd} run broke off (exit $c). Log: "${sh(log)}`;
  return `${run("coach", ` --days ${days}`)}; ${run("garden")}`;
}
