// A Claude session listening to Telegram (`factory session-listen`, started by the plugin's monitor with every
// interactive session). Each session registers itself in the spool folder; only the newest one alive is handed the
// owner's prompts, so no prompt is worked on twice, and when it closes the next one takes over. It also starts the hub.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FACTORY_VERSION } from "../version.js";
import { ackInbox, hubAlive, type InboxItem, unacked } from "./hub.js";

export interface ListeningSession {
  pid: number;
  project: string;
  /** Start time in milliseconds. */
  at: number;
  /** The factory bundle the session runs, and its version. */
  bin: string;
  version: string;
}

const sessionsDir = (dir: string) => join(dir, "sessions");
const sessionFile = (dir: string, pid: number) => join(sessionsDir(dir), `${pid}.json`);

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function registerSession(dir: string, s: ListeningSession): void {
  mkdirSync(sessionsDir(dir), { recursive: true, mode: 0o700 });
  writeFileSync(sessionFile(dir, s.pid), JSON.stringify(s), { mode: 0o600 });
}

export function leaveSession(dir: string, pid: number): void {
  rmSync(sessionFile(dir, pid), { force: true });
}

/** The session that gets the owner's prompts: the newest one still running. */
export function currentSession(dir: string, alive = running): ListeningSession | undefined {
  let names: string[];
  try {
    names = readdirSync(sessionsDir(dir));
  } catch {
    return undefined;
  }
  const open: ListeningSession[] = [];
  for (const name of names) {
    try {
      const s = JSON.parse(readFileSync(join(sessionsDir(dir), name), "utf8")) as ListeningSession;
      if (alive(s.pid)) open.push(s);
      else leaveSession(dir, s.pid);
    } catch {
      // Being written or removed right now: the next look sees it.
    }
  }
  return open.sort((a, b) => b.at - a.at || b.pid - a.pid)[0];
}

/** The bundle of the session in charge when it is newer than `version`: a plugin update lands in a new folder. */
export function newerBin(s: ListeningSession | undefined, version: string): string | undefined {
  return s && s.version.localeCompare(version, undefined, { numeric: true }) > 0 ? s.bin : undefined;
}

/** The waiting prompts if this session is the one to get them; they count as picked up from here on. */
export function takePrompts(dir: string, pid: number, now: Date, alive = running): InboxItem[] {
  if (currentSession(dir, alive)?.pid !== pid) return [];
  const items = unacked(dir, now, -1);
  for (const i of items) ackInbox(dir, i.id, now);
  return items;
}

const POLL_MS = 2000;
/** The hub is gone for a moment while it restarts itself on an update, so it counts as down only after a while. */
const DOWN_POLLS = 5;
/** After starting the hub, how long until it is tried again. */
const RETRY_POLLS = 150;

export async function runSession(deps: {
  dir: string;
  project: string;
  bin: string;
  startHub: () => void;
  /** How the session answers the owner, printed with each prompt. */
  reply: string;
}): Promise<never> {
  const { dir, project } = deps;
  const { pid, ppid } = process;
  registerSession(dir, { pid, project, at: Date.now(), bin: deps.bin, version: FACTORY_VERSION });
  process.on("exit", () => leaveSession(dir, pid));
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => process.exit(0));
  // Nobody reads the output any more: the session is gone.
  process.stdout.on("error", () => process.exit(0));
  let down = 0;
  for (;;) {
    // Waiting first gives an older session the time to see that this one took over.
    await new Promise((r) => setTimeout(r, POLL_MS));
    if (process.ppid !== ppid) process.exit(0);
    for (const i of takePrompts(dir, pid, new Date()))
      console.log(`PROMPT ${i.id} from the owner over Telegram: ${JSON.stringify(i.text)} (${deps.reply})`);
    if (hubAlive(dir, new Date())) down = 0;
    else if (currentSession(dir)?.pid === pid && ++down >= DOWN_POLLS) {
      deps.startHub();
      down = -RETRY_POLLS;
    }
  }
}
