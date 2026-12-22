// Orchestrator adapters (docs/orchestrator-contract.md): how one coding agent runs an eval task headless and how
// its output becomes the factory's usage records. Chosen with --runtime or FACTORY_RUNTIME; Claude Code by default.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import type { RunOptions } from "../evals/run.js";
import type { Task } from "../evals/task.js";
import type { CallUsage } from "../usage/stream.js";
import type { ModelProvider } from "../models/gateway.js";

export const EVAL_PROMPT = `EVAL RUN. The owner cannot be reached: no Telegram, no GitHub, no pushes, no network installs.
Work in this local git repository. Create a branch for the task and commit your work there.
Wherever you would ask the owner, take the recommended option yourself and append one line to EVAL_DECISIONS.md
at the repository root: "<event>: <choice> - <why>". <event> is an event name from factory/decisions.yml, exactly as
written there; if none fits, use "unknown_event". Finish with every project check green.`;

export interface RunUsage {
  ok: boolean;
  subtype: string;
  turns: number;
  durationMs: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  summary: string;
}

/** The levels the factory speaks in; each coding agent fills them with its own models. */
export const TIERS = ["strong", "mid", "cheap"] as const;
export type Tier = (typeof TIERS)[number];

export interface Runtime {
  /** The binary on PATH. */
  bin: string;
  /** This agent's model for each level. Absent: the agent has no fixed models (opencode takes any). */
  tiers?: Record<Tier, string>;
  /** One question, one answer, on the agent's own login: no tools and no project. Gets the agent's model name. */
  ask?: ModelProvider["chat"];
  /** The subscription's limits and how much of each is used, as the agent prints them; undefined when it cannot say. */
  planUsage?(): string | undefined;
  args(task: Task, opts: RunOptions, work: string): string[];
  /** Extra environment for the run (guards, keys); may write files under the workdir's .factory/. */
  env?(work: string): Record<string, string>;
  parse(stdout: string, work: string, opts: RunOptions): { usage: RunUsage; calls: CallUsage[] };
  /** A headless job (run-issue) in the project checkout. Absent for claude, whose jobs use buildJobArgs. */
  job?(o: JobRun): { args: string[]; env: Record<string, string> };
}

export interface JobRun {
  /** The full prompt: the Lead's instructions and the job. */
  prompt: string;
  /** The project checkout. */
  root: string;
  /** The factory home, which the job writes its notes to. */
  home: string;
  /** The attempt's run folder in the home: guards and config go here, never into the project. */
  dir: string;
  model?: string;
  /** Allowed shell command patterns (the job's `Bash(...)` rules without the wrapper). */
  bash: string[];
}

export const RUNTIME_NAMES = ["claude", "codex", "opencode"] as const;
export type RuntimeName = (typeof RUNTIME_NAMES)[number];

/** The runtime named by the flag, else FACTORY_RUNTIME, else claude; throws on an unknown name. */
export function runtimeName(flag?: string, env: NodeJS.ProcessEnv = process.env): RuntimeName {
  const name = flag || env.FACTORY_RUNTIME || "claude";
  if (!(RUNTIME_NAMES as readonly string[]).includes(name))
    throw new Error(`unknown runtime "${name}": use ${RUNTIME_NAMES.join(", ")}`);
  return name as RuntimeName;
}

export const emptyUsage = (summary = ""): RunUsage => ({
  ok: false,
  subtype: "no_output",
  turns: 0,
  durationMs: 0,
  costUsd: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  summary,
});

/** Each JSON line of a stream; other lines are skipped. */
export function jsonLines(stdout: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const line of stdout.split("\n")) {
    try {
      const o: unknown = JSON.parse(line);
      if (o && typeof o === "object") out.push(o as Record<string, unknown>);
    } catch {
      // not JSON
    }
  }
  return out;
}

/**
 * The prompt for a runtime without Claude Code's --agent and --append-system-prompt: the eval rules, the Lead's
 * instructions (front matter dropped) and the task. Such runtimes have no factory subagents, so the Lead does each
 * role's steps itself, following that role's file.
 */
export function inlinePrompt(task: Task, work: string): string {
  return withLead(join(work, ".claude", "agents", "lead.md"), [EVAL_PROMPT], `Task:\n${task.prompt}`);
}

/** `head`, then the Lead's instructions from `lead` (when the file exists), then `tail`. Role files are in `roles`. */
export function withLead(lead: string, head: string[], tail: string, roles = ".claude/agents"): string {
  const role = existsSync(lead) ? readFileSync(lead, "utf8").replace(/^---\n[\s\S]*?\n---\n/, "") : "";
  return [
    ...head,
    ...(role
      ? [
          "You are the factory's Lead. Your instructions follow. You cannot start subagents: where they say to hand work " +
            `to a role, do that role's steps yourself, following ${roles}/<role>.md.`,
          role.trim(),
        ]
      : []),
    tail,
  ].join("\n\n");
}

/**
 * A `git` first on PATH for runtimes without Claude Code's hooks (guard-main.mjs): refuses force pushes and pushes
 * to or from main/master, passes everything else to the real git. Returns the directory to put first on PATH.
 */
export function gitGuard(work: string): string {
  const dir = join(work, ".factory", "guard");
  const real =
    spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim() || "/usr/bin/git";
  mkdirSync(dir, { recursive: true });
  // shortcut: sees push anywhere in the arguments and reads the branch of the current directory (not -C); the
  // sandbox or a token without push rights is the real wall. Upgrade to a hook when the runtime has PreToolUse.
  const script = `#!/bin/sh
# Factory guard: no force push, no push to or from the default branch.
for a in "$@"; do [ "$a" = push ] && push=1; done
if [ -n "$push" ]; then
  branch=$("${real}" symbolic-ref --short HEAD 2>/dev/null)
  for a in "$@" "$branch"; do
    case "$a" in
      -f|--force|--force-with-lease*|+*|main|master|*:main|*:master|*/main|*/master)
        echo "Blocked by the factory: no force push and no push to the default branch." >&2; exit 1;;
    esac
  done
fi
exec "${real}" "$@"
`;
  writeFileSync(join(dir, "git"), script);
  chmodSync(join(dir, "git"), 0o755);
  return dir;
}
