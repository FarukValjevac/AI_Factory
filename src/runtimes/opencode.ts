// OpenCode as the orchestrator, on any OpenRouter model: `opencode run --format json` (docs/agent-runtimes.md).
// OpenCode has no OS sandbox, so the guards are its permission rules (the eval allow-list, web and pushes denied)
// plus the git guard first on PATH.
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { secret } from "../models/gateway.js";
import type { CallUsage } from "../usage/stream.js";
import { emptyUsage, gitGuard, inlinePrompt, jsonLines, type Runtime, type RunUsage } from "./runtime.js";

/** The eval allow-list (DEFAULT_ALLOWED_TOOLS) as OpenCode bash rules; the last matching rule wins. */
export const OPENCODE_CONFIG = {
  $schema: "https://opencode.ai/config.json",
  permission: {
    edit: "allow",
    webfetch: "deny",
    bash: {
      "*": "deny",
      "npm run *": "allow",
      "npm test*": "allow",
      "npx vitest *": "allow",
      "npx tsc *": "allow",
      "git *": "allow",
      "ls *": "allow",
      "cat *": "allow",
      "grep *": "allow",
      "mkdir *": "allow",
      "git push*": "deny",
    },
  },
};

interface StepPart {
  reason?: string;
  cost?: number;
  tokens?: { input?: number; output?: number; reasoning?: number; cache?: { read?: number; write?: number } };
}

/** Usage from OpenCode's JSON events: one `step_finish` per model call with tokens and its USD cost. */
export function parseOpencodeOutput(
  stdout: string,
  model = "opencode",
): { usage: RunUsage; calls: CallUsage[] } {
  const usage = emptyUsage(stdout.slice(-500));
  const calls: CallUsage[] = [];
  let last: string | undefined;
  let failed = false;
  for (const e of jsonLines(stdout)) {
    const part = (e.part ?? {}) as StepPart & { text?: string };
    if (e.type === "text" && part.text) usage.summary = part.text.slice(0, 2000);
    if (e.type === "error") failed = true;
    if (e.type !== "step_finish") continue;
    last = part.reason;
    const t = part.tokens ?? {};
    const call: CallUsage = {
      agent: "lead",
      instance: "lead",
      model,
      input: t.input ?? 0,
      output: (t.output ?? 0) + (t.reasoning ?? 0),
      cacheRead: t.cache?.read ?? 0,
      cacheCreation: t.cache?.write ?? 0,
      costUsd: part.cost ?? 0,
    };
    calls.push(call);
    usage.turns++;
    usage.inputTokens += call.input;
    usage.outputTokens += call.output;
    usage.cacheReadTokens += call.cacheRead;
    usage.cacheCreationTokens += call.cacheCreation;
    usage.costUsd += call.costUsd;
  }
  if (last !== undefined || failed) {
    usage.ok = !failed && last === "stop";
    usage.subtype = usage.ok ? "success" : "error";
  }
  return { usage, calls };
}

export const opencode: Runtime = {
  bin: "opencode",
  args: (task, opts, work) => {
    if (!opts.model) throw new Error("the opencode runtime needs --model openrouter/<vendor>/<model>");
    return ["run", "--format", "json", "--model", opts.model, inlinePrompt(task, work)];
  },
  env: (work) => opencodeEnv(work, OPENCODE_CONFIG),
  parse: (stdout, _work, opts) => parseOpencodeOutput(stdout, opts.model),
  job: ({ prompt, dir, model, bash }) => {
    if (!model)
      throw new Error("the opencode orchestrator needs orchestrator.model: openrouter/<vendor>/<model>");
    // The job's allow-list as bash rules. The job notes live in the home, outside the checkout.
    // shortcut: any outside folder may be edited (OpenCode has no sandbox anyway); limit it to the home once the
    // pattern form of external_directory is confirmed on the installed version.
    const config = {
      ...OPENCODE_CONFIG,
      permission: {
        edit: "allow",
        webfetch: "deny",
        external_directory: "allow",
        bash: { "*": "deny", ...Object.fromEntries(bash.map((b) => [b, "allow"])) },
      },
    };
    return { args: ["run", "--format", "json", "--model", model, prompt], env: opencodeEnv(dir, config) };
  },
};

/** The OpenRouter key, the config and the git guard, both under `base`/.factory/ (which the scored diff leaves out). */
function opencodeEnv(base: string, config: object): Record<string, string> {
  const dir = join(base, ".factory");
  const key = secret(
    "FACTORY_OPENROUTER_API_KEY",
    process.env,
    join(homedir(), ".config", "ai-factory", ".env"),
  );
  if (!key) throw new Error("No OpenRouter key: set FACTORY_OPENROUTER_API_KEY in ~/.config/ai-factory/.env");
  const file = join(dir, "opencode.json");
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify(config, null, 2));
  return {
    OPENROUTER_API_KEY: key,
    OPENCODE_CONFIG: file,
    PATH: `${gitGuard(base)}:${process.env.PATH ?? ""}`,
  };
}
