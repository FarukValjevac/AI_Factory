# Context and caching rules

Prompt caching makes repeated context cheap: a cache read costs a twentieth of fresh input (Opus 5.6: $0.20 instead of $4 per million tokens). It only works while the start of the prompt (the prefix) is byte-for-byte the same as last time. Every rule below keeps the prefix stable.

## How a call is put together

Claude Code sends, in this order: **tools → system prompt (agent file, CLAUDE.md, AGENTS.md, skill list) → messages**. The cache covers everything up to the last unchanged byte. A change early in that order invalidates everything after it.

```
[tools][role file][AGENTS.md][skills list] | [task message][tool results ...]
 └──────────── stable, cached ───────────┘   └──── changes every run ─────┘
```

## Rules

1. **Nothing volatile in prefix files.** No dates, times, ids, "last updated", or command output inside `AGENTS.md`, `CLAUDE.md`, `.claude/agents/*.md`, `.claude/skills/*/SKILL.md`, `factory/golden-examples/`, `factory/templates/`. `npm run context:check` fails on them (list of files: `prefix_files` in `factory/context-budgets.yml`).
2. **Volatile facts go in the task message.** Today's date, the branch, the issue text, the job folder: the Lead passes them in the message it sends, after the prefix.
3. **Append, don't edit.** Within a run, add new information as new messages. Never rewrite a file the system prompt was built from while agents are running; it changes the prefix for every later call.
4. **Same order every time.** Keep the tool list and the enabled skills and plugins stable for a run. Adding or removing an MCP server or plugin mid-run reorders the tools and breaks the cache.
5. **One role, one file.** A subagent's first call writes its prefix to the cache; later runs of the same role read it. Roles that share one long file instead of their own short file pay for content they don't use.
6. **Small prefix, then detail on demand.** Budgets (`factory/context-budgets.yml`) keep the always-loaded part small; details live in skills, which load only when a task needs them.

## Examples

| Bad (in a prefix file)                                                         | Good                                                              |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `Today is 2026-12-18.` <!-- prefix-check: ignore -->                           | The Lead's task message: `Date: <today>`                          |
| `Current branch: !\`git branch --show-current\`` <!-- prefix-check: ignore --> | The Implementer runs `git branch --show-current` when it needs it |
| `Last updated: 14:05` <!-- prefix-check: ignore -->                            | Nothing: git history records when a file changed                  |
| Editing `AGENTS.md` during a job to note progress                              | Progress goes in the job folder's `plan.md` (factory home)        |

A line can opt out with the comment `prefix-check: ignore` (only for documented examples like the ones above).

## How to see whether caching works

- Every eval run logs each API call to `evals/results/<run>/<task>.usage.jsonl` (role, model, effort, input, output, cache read, cache write, cost). The scorecard shows the **cache hit rate** overall and per role.
- A **cache break** is a conversation that pays for its full prefix 3+ calls in a row after its first call. The scorecard lists them; `npm run factory -- usage-check <log>` sends the owner a Telegram FYI.
- Measured: the first full-factory eval run (task b01) read 90.8% of its input from cache.
