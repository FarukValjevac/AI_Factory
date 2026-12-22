// Pins a job's guards. A job could change what guards it: the hooks of a repo that has its own (the factory's own
// checkout), the CLI, or the policy files in the factory home. Before the job starts, the hook scripts, the CLI and
// the policy files are copied into the run folder; environment variables point the hooks and the bridge at the copies:
//   FACTORY_PINNED_HOOKS  hook commands in .claude/settings.json run `${FACTORY_PINNED_HOOKS:-…/.claude/hooks}/x.mjs`
//   FACTORY_CLI           the CLI the approval bridge and the roles run
//   FACTORY_POLICY_ROOT   where the bridge and guard-implementers read decisions.yml and activation.yml
// Claude Code reads the hook commands once at startup. Between attempts the runner compares the settings files with
// the fingerprint taken here and does not retry when the job changed them.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Name of the folder that holds the pinned copies; guard-factory.mjs refuses writes to it. */
export const PINNED_DIR = "pinned-guards";

export interface PinnedGuards {
  /** Environment for the claude process. */
  env: Record<string, string>;
  /** Fingerprint of the hook settings at pin time (see guardFingerprint). */
  fingerprint: string;
}

const SETTINGS_FILES = [join(".claude", "settings.json"), join(".claude", "settings.local.json")];

/** Hash of the settings files that decide which hooks run; a missing file counts as missing. */
export function guardFingerprint(root: string): string {
  const h = createHash("sha256");
  for (const f of SETTINGS_FILES) {
    const p = join(root, f);
    h.update(`${f}\0${existsSync(p) ? readFileSync(p, "utf8") : "<missing>"}\0`);
  }
  return h.digest("hex");
}

/** The environment that points the hooks, the bridge and the roles at a folder of pinned guards. */
function guardEnv(pinned: string): Record<string, string> {
  const env: Record<string, string> = {};
  if (existsSync(join(pinned, "hooks"))) env.FACTORY_PINNED_HOOKS = join(pinned, "hooks");
  if (existsSync(join(pinned, "bin", "factory.mjs"))) env.FACTORY_CLI = join(pinned, "bin", "factory.mjs");
  if (["decisions.yml", "activation.yml"].some((f) => existsSync(join(pinned, f))))
    env.FACTORY_POLICY_ROOT = pinned;
  return env;
}

/**
 * Copies what the guards run and read into runDir/pinned-guards and returns the environment that uses the copies.
 * In a container (FACTORY_GUARDS set) the worker has already pinned them on a read-only mount: that is used as it
 * is, so the job cannot change its guards even with a script of its own (#259).
 */
export function pinGuards(
  root: string,
  runDir: string,
  from: { home: string; cli?: string },
  processEnv: NodeJS.ProcessEnv = process.env,
): PinnedGuards {
  if (processEnv.FACTORY_GUARDS)
    return { env: guardEnv(processEnv.FACTORY_GUARDS), fingerprint: guardFingerprint(root) };
  const pinned = join(runDir, PINNED_DIR);
  mkdirSync(pinned, { recursive: true });
  const hooks = join(root, ".claude", "hooks");
  if (existsSync(hooks)) cpSync(hooks, join(pinned, "hooks"), { recursive: true });
  if (from.cli && existsSync(from.cli)) cpSync(from.cli, join(pinned, "bin", "factory.mjs"));
  for (const f of ["decisions.yml", "activation.yml"]) {
    const p = join(from.home, f);
    if (existsSync(p)) cpSync(p, join(pinned, f));
  }
  return { env: guardEnv(pinned), fingerprint: guardFingerprint(root) };
}
