# Orchestrator contract

The factory's rules live in its own code and files. The orchestrator is the one coding agent that runs a job (or an
eval task) headless as the Lead. Today that is Claude Code (`claude -p --agent lead`). Any other runtime can take
its place if it does what this page lists. Adapters for other runtimes (#262) live in `src/runtimes/`; the runtimes compared against this
contract are in [agent-runtimes.md](agent-runtimes.md).

Each section says what the factory needs, then how Claude Code does it today (file and flag).

## 1. Start a job headless

The factory starts the orchestrator once per attempt, without a terminal, and waits for it to exit.

| Input         | Needed                                                                                                                                      | Claude Code today                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Working copy  | Runs in the project checkout (job) or a throwaway git repo (eval).                                                                          | `cwd` of the spawn (`scripts/factory.ts` run-issue, `src/evals/run.ts`)                          |
| Prompt        | One text prompt: the issue (`jobPrompt` in `src/jobs/job.ts`) or the eval task plus `EVAL_PROMPT`.                                          | `-p <prompt>`, `--append-system-prompt` for evals                                                |
| Role          | Loads the Lead's instructions (`.claude/agents/lead.md`) as its system prompt.                                                              | `--agent lead` (or `factory:lead` from the plugin)                                               |
| Other roles   | Can hand work to implementer, reviewer and clerk with their own instructions, or do their steps itself.                                     | `Agent` tool with subagents from `.claude/agents/`, library agents via `--agents <file>`         |
| Extra dirs    | Can read and write the factory home (notes, cards) outside the working copy.                                                                | `--add-dir <home>`, `--plugin-dir <factory>`                                                     |
| Environment   | Passes `FACTORY_HOME`, `FACTORY_CLI`, `FACTORY_HEADLESS=1`, `FACTORY_EVAL=1` and the pinned-guard paths through to every shell command.     | inherited by `spawnSync` and by Bash tool calls                                                  |
| Allowed tools | Edits files freely in the working copy; runs only allow-listed commands (npm, git, gh, the factory CLI). Anything else is refused or asked. | `--permission-mode acceptEdits`, `--allowedTools` (`JOB_ALLOWED_TOOLS`, `DEFAULT_ALLOWED_TOOLS`) |
| Model         | The model can be chosen per run, and per role where the runtime has roles.                                                                  | `--model`, `model:` and `effort:` in each agent's front matter                                   |

## 2. Outputs

| Output        | Needed                                                                                                    | Claude Code today                                                    |
| ------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Branch and PR | Job: branch `<issue>-<slug>`, a PR with `Closes #<n>`, never merged into the default branch by the job.   | `gh` through Bash; checked by `completionCheck` in `src/jobs/job.ts` |
| Eval work     | Eval: the change left in the working copy (committed or not); scored by `git diff main` and hidden tests. | `runTask` in `src/evals/run.ts`                                      |
| Notes         | Spec, plan, reviews, cards and `criteria.json` in the job folder of the factory home, never in the repo.  | Write tool into `--add-dir`                                          |
| Decisions     | Eval: one line per owner question in `EVAL_DECISIONS.md`.                                                 | Write tool                                                           |
| Exit status   | A final result that says success or error, with a short summary.                                          | stream-json `result` event: `subtype`, `is_error`, `result`          |

## 3. Usage and cost

The factory budgets every job and scores every eval by cost. The runtime must print machine-readable usage on stdout:

- per model call (or per turn): model, input, output and cached tokens; the agent or role that made it;
- at the end: total cost in USD (or tokens the factory can price), turns, duration.

Claude Code prints `--output-format stream-json --verbose`: `assistant` events with `message.usage` and
`parent_tool_use_id` per call, and a final `result` event with `total_cost_usd` and `num_turns`.
`src/usage/stream.ts` turns that into `CallUsage[]` (per role, cache breaks), `parseClaudeOutput` into `RunUsage`.
An adapter maps its own stream onto the same two types. A run with output but neither cost nor tokens counts as
"never worked" (`invalidRun`), so plan runs that report tokens without a price still count.

The budget cap must stop the run: Claude Code has `--max-budget-usd` and ends with `subtype: error_max_budget_usd`.
A runtime without a cap needs the runner's timeout as the bound.

## 4. Guards

Guards are code, not prompt text. Claude Code runs them as hooks (`.claude/settings.json`, `.claude/hooks/`,
pinned per job by `src/jobs/pin.ts`). A runtime must give the same protection, by hooks if it has them, else by its
sandbox or by the environment:

| Guard (hook)             | Protects                                                                        | Without hooks                                                                   |
| ------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `guard-main.mjs`         | No commit or push on main, no push to main, no force push, no job merge to main | a `git` shim first on `PATH`; a token without push rights to the default branch |
| `guard-secrets.mjs`      | No reading `.env*` or key files                                                 | keys only in the runner's environment, filtered from the agent's shell          |
| `guard-holdout.mjs`      | Building roles never see hidden acceptance scenarios                            | holdouts outside every writable or readable root of the sandbox                 |
| `guard-factory.mjs`      | A job may not edit its own guards, budgets or policy                            | pinned copies outside the sandbox's writable roots                              |
| `guard-hygiene.mjs`      | The factory stays invisible in the project's history                            | checked again by CI in the project                                              |
| `guard-implementers.mjs` | Caps parallel implementers, worktree isolation                                  | the runtime runs one agent at a time                                            |
| `post-edit.mjs`          | Prettier and `tsc` after each edit                                              | the project checks (`npm run check`) at the end                                 |

## 5. Headless permissions

A permission the allow-list does not cover must not hang the run. Claude Code calls the `PermissionRequest` hook
(`permission-bridge.mjs`): a risky request (delete, merge, dependency, deploy) becomes a Telegram card, and no answer
pauses the job (`paused.json` in the home, `classifyRun` → `paused`). Other off-allowlist calls are refused.
A runtime without such a hook must run with approvals off and a sandbox that refuses everything outside the
allow-list (no network, no writes outside the working copy). Owner decisions then go only through the clerk's
decision cards (`factory decide`), which are plain shell commands.

## 6. Done check and timeouts

- Done is decided by code, not by the orchestrator: jobs by `completionCheck` (the PR exists) and `criteriaOutcome`;
  evals by the task's checks after the run.
- Each run has a wall-clock timeout from the runner (evals: 45 min, `RunOptions.timeoutMs`); the watchdog
  (`src/watchdog/`) sees a running job by its marker file and its growing attempt log, so the runtime should stream
  its output as it goes.
- Long waits on the owner (decision cards, up to 4 h) need the runtime's shell timeout raised: Claude Code reads
  `BASH_DEFAULT_TIMEOUT_MS` and `BASH_MAX_TIMEOUT_MS`.

## 7. The agent as the source of models

The agent's own models do all the factory's work, on the login the owner already has. To add an agent, write one
adapter in `src/runtimes/` with these optional parts; without one, the factory does what the last column says.

| Part        | What it gives                                               | Claude Code                        | Without it                                                  |
| ----------- | ----------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------- |
| `tiers`     | the agent's model for `strong`, `mid` and `cheap`           | opus, sonnet, haiku (aliases)      | a level needs a model name, else the job stops              |
| `ask`       | one question, one answer, without tools or project settings | `claude -p` with a one-line prompt | reports arrive unshortened, `delegate` fails with a message |
| `planUsage` | how much of the subscription's limits is used               | `/usage`, free, about 3 seconds    | only the dollar caps hold a job back                        |

## Claude Code against the contract

Claude Code meets every section: headless `-p`, roles as subagents, stream-json usage with cost, budget cap, hooks
for guards and permissions, environment-controlled shell timeouts. It is the reference; gaps of other runtimes are
measured against it in [agent-runtimes.md](agent-runtimes.md).
