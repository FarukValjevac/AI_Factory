# Agent runtimes compared

Which coding-agent CLIs could replace Claude Code as the factory's orchestrator, measured against
[orchestrator-contract.md](orchestrator-contract.md). Checked against public docs in December 2026; flags move fast,
so confirm with each tool's `--help` before relying on one. "Not documented" means the official docs do not say.

## Summary

| Runtime     | Headless command                                     | Permissions and guards                                          | Usage output                               | Subagents        | Models                                           | Licence     |
| ----------- | ---------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------ | ---------------- | ------------------------------------------------ | ----------- |
| Claude Code | `claude -p --agent lead --output-format stream-json` | allow-list, permission modes, hooks (PreToolUse, Permission…)   | per call tokens, total USD, budget cap     | yes (`Agent`)    | Claude                                           | proprietary |
| Codex CLI   | `codex exec --json`                                  | OS sandbox (read-only, workspace-write), approval policy, hooks | `turn.completed.usage` tokens, no USD      | yes (`agents.*`) | OpenAI, Responses-API providers, ollama/lmstudio | Apache-2.0  |
| OpenCode    | `opencode run --format json`                         | allow/ask/deny rules per action, `--auto`; no OS sandbox        | `step_finish` tokens and USD cost per step | yes              | 75+ providers, OpenRouter built in               | MIT         |
| Aider       | `aider --message "<p>" --yes`                        | `--yes` approves all; no hooks, no sandbox                      | none machine-readable                      | no               | any LiteLLM model, OpenRouter                    | Apache-2.0  |
| Goose       | `goose run -t "<p>" --output-format stream-json`     | modes (not checked)                                             | stream-json, schema not documented         | sub-recipes      | 85+ providers, OpenRouter, local                 | Apache-2.0  |
| Kimi Code   | `kimi -p "<p>" --output-format stream-json`          | print mode always `auto`; lifecycle hooks can gate tools        | stream-json, fields not documented         | built-in roles   | Kimi, compatible providers                       | MIT         |

Kimi's first CLI (MoonshotAI/kimi-cli) is archived in favour of Kimi Code. Gemini CLI's docs announce its
replacement by Antigravity CLI, and the OpenHands CLI repository says it is no longer actively maintained; all three
are left out.

## Per runtime

### Codex CLI (OpenAI)

- Headless: `codex exec --json "<prompt>"` prints JSONL: `thread.started`, `turn.started`, `item.*`
  (`agent_message`, `command_execution`, file changes), `turn.completed` with `usage` {`input_tokens`,
  `cached_input_tokens`, `output_tokens`, `reasoning_output_tokens`}, `turn.failed`, `error`. No cost field: the
  factory prices tokens itself, and on a ChatGPT plan there is no per-run price at all.
- Guards: a real OS sandbox (`--sandbox workspace-write`: writes only in the working copy, network off by default),
  `approval_policy = never` for headless runs, execpolicy rules, and hooks (PreToolUse, PermissionRequest,
  PostToolUse, Stop and more) behind `features.hooks`. The closest match to Claude Code's model.
- Subagents through `agents.<name>` config; reads AGENTS.md natively.
- Models: OpenAI by default; other providers only through the Responses API (`model_providers.<id>.wire_api =
"responses"`), local ones with `--oss`. OpenRouter is not documented as a provider.
- Gaps against the contract: no USD cost, no budget cap (the runner's timeout bounds the run), roles are config
  files instead of `.claude/agents/*.md`.
- Sources: [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode),
  [config reference](https://learn.chatgpt.com/docs/config-file/config-reference),
  [sandboxing](https://developers.openai.com/codex/concepts/sandboxing), [repo](https://github.com/openai/codex).

### OpenCode (sst)

- Headless: `opencode run --format json --model openrouter/<vendor>/<model> "<prompt>"`, NDJSON events
  `step_start`, `text`, `tool_use`, `step_finish`, `error`. Each `step_finish` part carries `cost` (USD) and
  `tokens` {`input`, `output`, `reasoning`, `cache`: {`read`, `write`}}; the run's cost is the sum. The event schema
  is documented by third parties, not by OpenCode itself.
- Guards: permission rules per action (`shell`, `edit`, `webfetch`, `websearch`, `external_directory`, `subagent`)
  with `allow`, `ask` or `deny`; shell patterns such as `git push*` can be denied. No OS sandbox: a shell command can
  still reach the network, so confinement needs a container or the factory's own guards.
- Models: OpenRouter is a built-in provider (`OPENROUTER_API_KEY`), so any OpenRouter model, paid or free.
- Gaps: no budget cap in `run`, no hooks equivalent to PermissionRequest (a denied action just fails).
- Best fit for a cheap OpenRouter prototype: usage and cost come out in the format the factory needs.
- Sources: [CLI](https://opencode.ai/docs/cli/), [providers](https://opencode.ai/docs/providers/),
  [permissions](https://opencode.ai/docs/permissions/),
  [JSON event cheatsheet](https://takopi.pages.dev/reference/runners/opencode/stream-json-cheatsheet),
  [repo](https://github.com/sst/opencode).

### Aider

- Headless: `aider --model openrouter/<vendor>/<model> --message "<prompt>" --yes <files>`; OpenRouter through
  `OPENROUTER_API_KEY`.
- No machine-readable usage, no hooks, no sandbox, no subagents; it edits the files it is given rather than running
  an autonomous tool loop. A weak fit for the orchestrator role; useful as a one-shot editor.
- Sources: [scripting](https://aider.chat/docs/scripting.html),
  [OpenRouter](https://aider.chat/docs/llms/openrouter.html), [repo](https://github.com/Aider-AI/aider).

### Goose

- Headless: `goose run -t "<prompt>" --output-format stream-json --no-session --provider <p> --model <m>`; recipes
  for repeatable jobs. Many providers including OpenRouter and local models. Now hosted by the Linux Foundation.
- The stream-json schema is not documented, so usage parsing would be guesswork until checked against real output.
- Sources: [running tasks](https://goose-docs.ai/docs/guides/running-tasks), [repo](https://github.com/block/goose).

### Kimi Code (Moonshot)

- Headless: `kimi -p "<prompt>" --output-format stream-json [--agent-file lead.md]`; exit codes 0 ok, 1 error,
  4 session locked. Print mode always runs in `auto` approval; lifecycle hooks can block tool calls, so guards could
  be ported.
- Models: Kimi, plus compatible providers added with `kimi provider add`. Usage fields not documented.
- Sources: [kimi command](https://moonshotai.github.io/kimi-code/en/reference/kimi-command),
  [repo](https://github.com/MoonshotAI/kimi-code).

## What each needs from the contract

| Contract part        | Codex CLI                                     | OpenCode                                           | Aider, Goose, Kimi Code        |
| -------------------- | --------------------------------------------- | -------------------------------------------------- | ------------------------------ |
| Role prompt          | Lead file inlined into the prompt             | Lead file inlined, or an OpenCode agent file       | inlined (Kimi: `--agent-file`) |
| Usage                | tokens from `turn.completed`; price per model | tokens and USD from `step_finish`                  | none (Aider) or undocumented   |
| Budget cap           | runner timeout                                | runner timeout                                     | runner timeout                 |
| Guards               | sandbox + `git` shim; hooks later             | deny rules (`git push*`, web, outside dirs) + shim | shim only                      |
| Headless permissions | `approval_policy=never`, sandbox refuses      | rules: allow listed, deny the rest                 | approve-all: needs a container |

## Recommendation

- Codex CLI for the closest guard model (sandbox and hooks); it needs an OpenAI login or key.
- OpenCode for running on any OpenRouter model with cost reporting; it needs deny rules and the `git` shim because
  it has no sandbox.
- Aider, Goose and Kimi Code: document only until a concrete need; none reports usage the factory can trust today.

## Adapters in the factory

`src/runtimes/` holds one adapter per runtime: `claude` (today's invocation, unchanged), `codex` and `opencode`.
`npm run eval -- run --runtime <name>` or `FACTORY_RUNTIME` picks one; Claude Code is the default. Each adapter
builds the command, adds its guards to the environment and maps the runtime's output onto `RunUsage` and
`CallUsage`, so scorecards compare runtimes directly.

| Contract part | `codex`                                                                        | `opencode`                                                                 |
| ------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Start         | `codex exec --json --ephemeral -C <work>`                                      | `opencode run --format json --model <openrouter model>`                    |
| Lead role     | `lead.md` inlined in the prompt; no subagents, the Lead does each role's steps | same                                                                       |
| Usage         | tokens per turn; cost 0 (plan, no price)                                       | tokens and USD per step                                                    |
| Guards        | `workspace-write` sandbox, network off, `approval_policy=never`, `git` guard   | permission rules (eval allow-list, web and `git push` denied), `git` guard |
| Key           | the Codex login                                                                | `FACTORY_OPENROUTER_API_KEY`, passed as `OPENROUTER_API_KEY`               |

Missing compared with Claude Code: subagents for the factory roles, the budget cap (only the 45-minute timeout
bounds a run), the PermissionRequest bridge to Telegram and the edit hooks (format, typecheck, secrets, holdout). Jobs
(`run-issue`) use them when the project's home `activation.yml` sets `orchestrator` (see the usage guide). The `git` guard is a shell shim in `.factory/guard/` of the
workdir, which the agent could rewrite; Codex's sandbox (no network) is the real wall, OpenCode has none, so the
OpenRouter key is visible to its shell commands. Use OpenCode only on eval tasks and throwaway copies.

## Prototype run: one eval task on OpenRouter

The live prototype for [#235](https://github.com/FarukValjevac/AI_Factory/issues/235) runs task `r01` (extract a
function, one file to add, `npm run check` as the check) with OpenCode on a cheap OpenRouter model.

1. Install OpenCode once, outside the repository: `npm install -g opencode-ai`. Check that `opencode run --help`
   still lists `--format json` and `--model`, and that the `permission` block in `src/runtimes/opencode.ts` matches
   the installed version's [permissions page](https://opencode.ai/docs/permissions/).
2. Set a spending limit on the OpenRouter key (OpenCode has no budget cap; only the 45-minute timeout bounds it).
3. Run it (`FACTORY_OPENROUTER_API_KEY` comes from the environment or `~/.config/ai-factory/.env`):

```sh
npm run eval -- run r01 --runtime opencode --model openrouter/qwen/qwen3-coder --name opencode-proto-v1
```

Expected cost: about $0.10 to $0.30. Claude Code used 150k to 250k input tokens (mostly cache reads) and 4k to 6k
output tokens on this task; at [qwen3-coder's price](https://openrouter.ai/qwen/qwen3-coder) ($0.30 per million input,
$1.00 per million output, cheapest endpoint) twice that many tokens costs under $0.30. The model is not in
`factory/models.yml`; the task's code is this public repository's fixture, so no project data leaves the machine.

Compare with Claude Code: `npm run eval -- score opencode-proto-v1 --against baseline-v1` shows pass or fail for
`r01`, and the run's `r01-extract-csv-cell.json` holds cost, tokens and turns. Claude Code's reference for `r01`:

| Run             | Passed | Cost (API-equivalent) | Turns | Time    |
| --------------- | ------ | --------------------- | ----- | ------- |
| `baseline-v1`   | yes    | $0.67                 | 17    | 2.1 min |
| `depth-with-v1` | yes    | $0.57                 | 16    | 1.3 min |

Record the result in [#235](https://github.com/FarukValjevac/AI_Factory/issues/235) and commit the run under
`evals/results/opencode-proto-v1/`.
