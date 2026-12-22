import { claude } from "./claude.js";
import { codex } from "./codex.js";
import { opencode } from "./opencode.js";
import { TIERS, type Runtime, type RuntimeName, type Tier } from "./runtime.js";

export const RUNTIMES: Record<RuntimeName, Runtime> = { claude, codex, opencode };

/** A level (strong, mid, cheap) as the host's model; any other name is a model already and passes through. */
export function hostModel(host: RuntimeName, model: string): string {
  if (!(TIERS as readonly string[]).includes(model)) return model;
  const found = RUNTIMES[host].tiers?.[model as Tier];
  if (!found)
    throw new Error(
      `the ${host} agent has no model for "${model}": write a model name in activation.yml levels`,
    );
  return found;
}

/**
 * The coding agent this process was started from, by the variables it sets for its shell commands. OpenCode is
 * left out: it needs a model chosen by the owner, so it is always set by hand.
 */
export function detectHost(env: NodeJS.ProcessEnv = process.env): RuntimeName | undefined {
  if (env.CLAUDECODE) return "claude";
  // shortcut: not checked against a real Codex session (no Codex plan); confirm when someone runs init from Codex.
  if (Object.keys(env).some((k) => k.startsWith("CODEX_SANDBOX"))) return "codex";
  return undefined;
}
