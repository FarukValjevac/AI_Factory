// Weekly self-improvement on the owner's machine: the Agent Coach and then the Context Gardener, every Monday,
// started by launchd (macOS) with the local Claude Code login, so no repository secret is needed (#48). On other
// systems `factory schedule install` prints a crontab line instead. A run missed while the Mac slept starts on wake.
import { join } from "node:path";

export const WEEKLY_LABEL = "com.ai-factory.weekly";

export interface WeeklySchedule {
  /** Absolute path of node. */
  node: string;
  /** Absolute path of factory/bin/factory.mjs. */
  cli: string;
  /** The factory checkout the Coach and Gardener improve. */
  project: string;
  /** PATH for the run: claude, gh and git must be on it. */
  path: string;
  /** Folder for the run's log. */
  logDir: string;
  /** launchd: 0 or 7 = Sunday, 1 = Monday. */
  weekday?: number;
  hour?: number;
  minute?: number;
}

const xml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** The shell command of one weekly run: Coach first, then Gardener, each with a dated line in the log. */
export function weeklyCommand(s: WeeklySchedule): string {
  const run = (cmd: string) =>
    `echo "== $(date -u +%FT%TZ) ${cmd}"; ${sh(s.node)} ${sh(s.cli)} --project ${sh(s.project)} ${cmd}`;
  return `${run("coach")}; ${run("garden")}`;
}

export function weeklyPlist(s: WeeklySchedule): string {
  const log = join(s.logDir, "weekly.log");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${WEEKLY_LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>/bin/sh</string><string>-c</string><string>${xml(weeklyCommand(s))}</string></array>
  <key>WorkingDirectory</key><string>${xml(s.project)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xml(s.path)}</string></dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Weekday</key><integer>${s.weekday ?? 1}</integer>
    <key>Hour</key><integer>${s.hour ?? 7}</integer>
    <key>Minute</key><integer>${s.minute ?? 0}</integer>
  </dict>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
}

/** The same schedule as a crontab line, for systems without launchd. */
export function weeklyCron(s: WeeklySchedule): string {
  const log = join(s.logDir, "weekly.log");
  return `${s.minute ?? 0} ${s.hour ?? 7} * * ${s.weekday ?? 1} cd ${sh(s.project)} && PATH=${sh(s.path)} /bin/sh -c ${sh(weeklyCommand(s))} >> ${sh(log)} 2>&1`;
}

/** Folders macOS keeps from background (launchd) jobs until the program is allowed under Privacy & Security. */
const PROTECTED = ["Documents", "Desktop", "Downloads", join("Library", "Mobile Documents")];

/**
 * A warning when the project sits in a folder macOS protects: the job then hangs at start, waiting for
 * a permission nobody sees. Undefined when the folder is fine or the system is not macOS.
 */
export function protectedFolderWarning(
  project: string,
  home: string,
  node: string,
  platform: string,
): string | undefined {
  if (platform !== "darwin") return undefined;
  const hit = PROTECTED.find((f) => project === join(home, f) || project.startsWith(join(home, f) + "/"));
  if (!hit) return undefined;
  return (
    `${project} is inside ~/${hit}, which macOS keeps from background jobs: the weekly run would hang at start. ` +
    `Allow it once: System Settings > Privacy & Security > Full Disk Access > + > ${node}. ` +
    `Or move the checkout outside ~/${hit}.`
  );
}
