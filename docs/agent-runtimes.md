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
bounds a run), the PermissionRequest bridge to Telegram, the edit hooks (format, typecheck, secrets, holdout), and
use by jobs (`run-issue` still starts Claude Code). The `git` guard is a shell shim in `.factory/guard/` of the
workdir, which the agent could rewrite; Codex's sandbox (no network) is the real wall, OpenCode has none, so the
OpenRouter key is visible to its shell commands. Use OpenCode only on eval tasks and throwaway copies.
