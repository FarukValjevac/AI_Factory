# AI Factory

A multi-agent software factory: a small team of AI agents that plans, builds, tests and reviews software, gated by checks that run as code. The owner steers it from Telegram.

> Status: under construction. The owner guide below marks what works today. Work is tracked on the [project board](https://github.com/users/FarukValjevac/projects/16) and in [issues](https://github.com/FarukValjevac/AI_Factory/issues).

## Principles

- **Verifiable:** every change passes CI gates (format, lint, typecheck, tests, secret and dependency scans). An eval set measures whether the factory is getting better.
- **Small core, grown by evidence:** four roles to start (Lead, Implementer, Reviewer, Clerk). A new role is kept only if the eval scores improve with it.
- **Handoffs through files:** specs, plans, reviews and decisions live in the repo, not in chat.
- **Owner in the loop from the phone:** decisions and approvals arrive as Telegram cards and are logged in the repo.
- **Cost-aware:** cache-friendly context ordering, per-call usage logging, and cost tracked per completed task.

## Roadmap

| Phase             | Stories                                                                                                                                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 · Foundation    | [US-01](https://github.com/FarukValjevac/AI_Factory/issues/1) repo and gates · [US-02](https://github.com/FarukValjevac/AI_Factory/issues/8) core agents · [US-03](https://github.com/FarukValjevac/AI_Factory/issues/15) skills and golden examples |
| 1 · Phone control | [US-04](https://github.com/FarukValjevac/AI_Factory/issues/20) Telegram decisions                                                                                                                                                                    |
| 2 · Verifiability | [US-05](https://github.com/FarukValjevac/AI_Factory/issues/25) evals and scorecard · [US-06](https://github.com/FarukValjevac/AI_Factory/issues/30) cost and caching                                                                                 |
| 3 · Scale         | [US-07](https://github.com/FarukValjevac/AI_Factory/issues/35) headless runs · [US-08](https://github.com/FarukValjevac/AI_Factory/issues/40) new roles · [US-09](https://github.com/FarukValjevac/AI_Factory/issues/46) self-improvement            |
| v1                | [US-10](https://github.com/FarukValjevac/AI_Factory/issues/50) acceptance run                                                                                                                                                                        |

> **CI paused (since 2026-12-18):** the account reached its GitHub Actions limit, so the automatic triggers in `.github/workflows/` are commented out and Dependabot opens no PRs. Until they are restored ([#152](https://github.com/FarukValjevac/AI_Factory/issues/152)), run the same checks locally before merging: `npm run check`, `npm audit --audit-level=high`, and `BASE_SHA=$(git merge-base origin/main HEAD) PR_BODY="$(gh pr view --json body -q .body)" npm run -s gate:pr`. Hands-off jobs from the `factory` label and the weekly Coach and Gardener do not run either; use `run-issue`, `coach` and `garden` from the terminal.

## Usage: building software with the factory

This is the owner's guide. ✅ = works today · 🚧 = planned, with the issue that delivers it.

### Step 1: One-time setup

|     | What you do                                                                                                                                                                                                                                                                                                                                                                                                                                                               |     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| a   | Install [Claude Code](https://code.claude.com) and log in with your claude.ai account                                                                                                                                                                                                                                                                                                                                                                                     | ✅  |
| b   | Install the factory into the project you want built. In Claude Code: `/plugin marketplace add FarukValjevac/AI_Factory` (private repo: uses your GitHub login), `/plugin install factory@ai-factory`, then in that project `/factory:init`. It copies `factory/` (decisions, caps and budgets, templates, the CLI) into the project; edit those files to tune the factory per project                                                                                     | ✅  |
| c   | Connect Telegram: create two bots with @BotFather and follow [docs/telegram.md](docs/telegram.md) (about 10 minutes; you enter the tokens yourself, never in chat)                                                                                                                                                                                                                                                                                                        | ✅  |
| d   | For hands-off runs from GitHub: run `claude setup-token` (uses your Claude subscription, no API credits), then `gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo <you>/<repo>` and paste the token at its prompt. An `ANTHROPIC_API_KEY` secret works instead if you have API credits                                                                                                                                                                                         | ✅  |
| e   | Optional, recommended: add the owner's skills. Claude Code offers to install them the first time you open the repo; or run `claude plugin marketplace add FarukValjevac/agent-skills`, then `claude plugin install github-story-to-merge@faruk-agent-skills` and `claude plugin install agents-md-from-codebase@faruk-agent-skills`, plus `claude plugin install engineering-standards@faruk-agent-skills` (testing, security and TypeScript standards the roles rely on) | ✅  |

### Step 2: Give the factory a job

**First, the kickoff.** Before a project's first job you settle its formalities: purpose and users, stack, platforms, hosting, login, data protection, languages, money, design, budget, quality bar, what needs your approval, and license. Run `/factory:kickoff` in the project (the session asks you, four questions at a time, each with a recommendation), or `node factory/bin/factory.mjs kickoff` to get each question as a Telegram decision card. Answers land in `factory/kickoff.md`; commit it, and put the budget answer into `factory/activation.yml`. Running it again asks only what is still open; a timeout or _Later_ pauses (exit 5) and never picks for you. `kickoff --list` prints the open questions; `kickoff-answer <id> "<answer>"` records one. Edit `factory/templates/kickoff.yml` to change the questions for a project. Until every question has an answer, `run-issue` starts nothing: it comments on the issue and exits `6` (`needs_kickoff`). ✅

Pick one of two ways:

- **From your laptop or phone (interactive):** in your project, `/factory:start <request>`, e.g. `/factory:start add CSV export to the invoices page`. The session becomes the Lead: it writes a spec and a plan, then delegates to `factory:implementer`, `factory:reviewer` and `factory:clerk`. For Telegram, start Claude Code with `--channels plugin:telegram@claude-plugins-official` first. Inside this repo, `claude --agent lead` does the same. ✅
- **From GitHub (hands-off):** open an issue describing what you want and add the `factory` label. A GitHub Action works it headless and comments on the issue: the pull request link, or why it paused or stopped. Only you (the repo owner) can start a run. ✅ in this repo, once these repository secrets exist: `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY` (required), `FACTORY_TELEGRAM_BOT_TOKEN` and `FACTORY_TELEGRAM_OWNER_ID` (for decisions), `FACTORY_GH_TOKEN` (a fine-grained token, so CI runs on the factory's pull requests). 🚧 other projects need the plugin [#75](https://github.com/FarukValjevac/AI_Factory/issues/75)
- **From the terminal, same flow:** `node factory/bin/factory.mjs run-issue <n>` (in this repo also `npm run factory -- run-issue <n>`). The label workflow ships in this repo only for now; copy `.github/workflows/factory-job.yml` into another project to use it there.
- **Project skills:** `factory init` keeps a project's skills in `skills/<name>/SKILL.md` and links `.claude/skills` to that folder. Claude Code loads them through the link, and headless jobs can create and improve them: Claude Code refuses writes inside `.claude/` in headless runs, even with allow rules. A project that already has a real `.claude/skills` folder is told how to move it. ✅
- **Cards from jobs:** jobs may run the factory CLI's `decide`, `notify` and `log-decision`, so a job's question reaches you on Telegram and the job pauses until you answer. ✅
- **Merges inside a job:** a job may merge its task pull requests into its own integration branch (`gh pr merge`), never into the default branch: the guard blocks that, and the owner or operator merges the final pull request after the job. ✅
- **Commands a job may run:** a fixed safe list (tests, lint, git, `gh pr`); a project adds its own in `factory/activation.yml` → `jobs.extra_allowed_tools`, e.g. `"Bash(npm install *)"` for a new app that adds dependencies. Anything else is denied in a headless run. ✅
- **No Telegram in a headless job:** when the Lead needs a decision, `decide` marks the job paused and the 🏭 comment explains the question, so the job ends `paused`, never `done`. ✅
- **Budgets:** `factory/activation.yml` → `budgets` (per job, per day, retries). Amounts are **API-equivalent cost**: what the run would cost at API prices. On a subscription nothing is billed per token; the figure measures how much of your plan's usage a job takes. A job stops when it hits its budget; the check runs after each model call, so it can overshoot by one call. Spend is recorded in `.factory/runs/ledger.jsonl`.
- **What a run reports:** `run-issue` prints a JSON result on stdout (`issue`, `status`, `attempts`, `costUsd`, `summary`, `pullRequest`, `cacheBreaks`) and posts a 🏭 comment on the issue. The status sets the exit code; in GitHub Actions any exit other than `0` shows the workflow run as failed; the comment and the status say why:

  | Status              | Exit | Meaning                                                                                                                                                                                                                                                                                                                  | What to do                                                                                                                                                                                         |
  | ------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `done`              | 0    | The run finished. The comment links the pull request, or says no pull request was found                                                                                                                                                                                                                                  | Review the pull request (Step 4). If none was found, read the summary in the comment and the run logs                                                                                              |
  | `paused`            | 5    | Stopped: a decision card got no answer in time (or _Later_), or the run needed approval but Telegram is not configured or the approval bridge failed. The comment always says "waiting for your answer on Telegram"; the cause is the line that starts with `Paused` in the last `attempt-<n>.jsonl`. Nothing resumes it | Re-run the job and answer the new card while it is open (Step 3). If no card arrived, set up Telegram ([docs/telegram.md](docs/telegram.md)) first                                                 |
  | `budget_exceeded`   | 1    | Stopped at `budgets.job_max_usd`, or at what was left of today's budget                                                                                                                                                                                                                                                  | Check the logs for where the money went; split the issue or raise the budget in `factory/activation.yml`                                                                                           |
  | `refused_daily_cap` | 1    | Not started: `budgets.daily_max_usd` is already spent today                                                                                                                                                                                                                                                              | Re-run after midnight UTC, or raise the cap in `factory/activation.yml`                                                                                                                            |
  | `failed`            | 1    | Crashed on every attempt (`1 + budgets.max_retries` in total)                                                                                                                                                                                                                                                            | Read the end of the last `attempt-<n>.jsonl` (e.g. an expired token or an API error); if it is empty, read the command's stderr (in Actions, the _Run the job_ step log). Fix the cause and re-run |

  To re-run, remove the `factory` label and add it again, or run `run-issue <n>` again. Exit code `2` means the issue number was missing or invalid. Exit `1` with nothing on stdout means the command itself failed (e.g. `gh` not logged in); read stderr.

- **Logs:** each started run writes `.factory/runs/<issue>-<timestamp>/` with `attempt-<n>.jsonl` (the raw Claude stream of each attempt) and `usage.jsonl` (per-call usage); spend goes to `.factory/runs/ledger.jsonl`. In GitHub Actions, `.factory/runs/` is uploaded as the artifact `factory-run-<issue>` (kept 14 days), on the workflow run's page.

### Step 3: Answer decisions on your phone

The factory sends a Telegram card only when `factory/decisions.yml` says the decision is yours (scope, architecture, new dependencies, spending, merging, deploying). Each card has options, a recommendation and often a diagram. Tap an option, or _Discuss_ to reply in text. No answer means the work pauses; it never picks for you. Every answer is logged in `docs/decisions/`. ✅ (after Step 1c; without Telegram the Lead asks in the terminal instead)

- **Talk to the factory from Telegram (hub):** run `node factory/bin/factory.mjs listen` on the machine where Claude Code runs (keep it running, e.g. `nohup … &`). It is then the only program that reads the decision bot; decision cards read its spool. ✅
  - Any text you send goes to the Claude session as a prompt (printed as `PROMPT <id> "<text>"`; the session watches the hub's output and runs `factory inbox-ack <id>` when it picks one up). The bot confirms with "📥 Passed to Claude".
  - `/usage`: Claude Code's usage (session and week, reset times). `/status`: the projects in `factory/projects.yml`. `/help`.
  - Alerts without asking: session or weekly usage at 90 % and 100 % (checked every 20 minutes), a message nobody picked up within 5 minutes (the session stopped or is stuck), and every job that ends `failed` or `budget_exceeded`.
  - Files: `~/.local/state/ai-factory/telegram/` (or `FACTORY_TELEGRAM_SPOOL`), readable only by you.
- **Links:** every `#123`, `Repo#123` or `owner/repo#123` in a card or FYI is a link to that issue or pull request. ✅
- **Design questions** (`design_choice`) come with a picture per option, e.g. a screenshot of each variant, sent above the card. A design card without an example for every option is refused before anything is sent. Cards add pictures with `examples: [{ "option": 0, "image": "docs/design/a.png", "note": "…" }]` (png, jpg or webp inside the project). ✅

In headless runs (no terminal), anything the run is not allowed to do on its own (deleting data, pushing to main or merging, installing a package, deploying) also arrives as a card. A harmless command that is merely missing from the allowlist is refused without asking you, and the agent rephrases it: **Allow** or **Deny**. Silence pauses the run. ✅ pausing · 🚧 answering from the phone needs the decision bot ([#21](https://github.com/FarukValjevac/AI_Factory/issues/21)) A headless job also cannot change its own guards: hooks, settings, the factory CLI, `factory/decisions.yml` and the budgets in `factory/activation.yml`. Switching to another branch does not help it either: the job keeps the hooks it started with. When an issue is about the factory itself, run it with `FACTORY_SELF_EDIT=1`. ✅

### Step 4: Review and merge

The Implementer opens a pull request, CI runs every gate, and the Reviewer checks the diff against the spec. You get a merge card when everything is green. ✅ gates and PR flow · 🚧 agents [#8](https://github.com/FarukValjevac/AI_Factory/issues/8)

### Step 5: Check how good the factory is

Run the eval set to see pass rate, cost per completed task (API-equivalent; on a subscription it uses plan usage, not money), cache hit rate and how often you had to step in. ✅

```sh
npm run eval -- run --name my-run          # all 28 tasks, headless, about $1 each; scorecard compares with the last run
npm run eval -- run h --roles implementer=sonnet,lead=:medium   # cheaper roles for this run only (cost benchmark)
npm run eval -- run b0 --name bugs-only    # only tasks whose id starts with b0
npm run eval -- run h --name hard-only     # only the 8 hard tasks (h01-h08)
npm run eval -- run h --name hard-only --resume   # after a stop: keep finished tasks, run the rest
npm run eval -- score my-run               # re-print a scorecard
npm run eval -- ablate .claude/agents/lead.md#Flow b0 --reps 2   # does this context earn its tokens?
npm run eval -- trial code-scout --reps 3  # does a new role help? runs with and without it, verdict keep/drop
```

**New roles join only on evidence** ✅: a new role starts under `trials` in `factory/activation.yml`, where the Lead never uses it. `npm run eval -- trial <role>` runs the same tasks with and without it and recommends keep only if the pass rate rises or your decisions per task fall beyond noise, nothing gets worse, and cost per task rises by at most 20 %. You get the keep/drop question as a decision card; your answer is logged in `docs/decisions/`. Protocol: [docs/adding-roles.md](docs/adding-roles.md). Add `--dry-run` to check the wiring without using your plan.

If your plan's usage limit is reached mid-run, the run stops instead of scoring tasks the model never worked on; rerun later with the same `--name` and `--resume`. Results and `scorecard.md` land in `evals/results/<run>/`, with a per-call usage log per task (`<task>.usage.jsonl`: role, model, effort, tokens, cost). The scorecard shows cost by role and any cache breaks; `npm run factory -- usage-check <log>` sends you a Telegram FYI when a conversation stopped reading the cache. The committed baseline is `evals/results/baseline-v1` (20/20 passed, $0.82 per task API-equivalent; known weaknesses in its `NOTES.md`). ✅

**Hard subset** ✅: the 20 original tasks are at the ceiling (100 %), so an ablation or role trial there can only show harm. The tasks `h01`-`h08` are harder (multi-file features, a spec that implies more than it says, a bug far from its symptom, a refactor across 8 files, untrusted input, a performance limit) and are meant to pass only partly. Use them for ablations and trials: `npm run eval -- trial <role> h --reps 3`.

### Step 6: Let it improve

Once a week the Agent Coach turns failures into fixes and the Context Gardener trims stale context. Both open pull requests; changes to agents and skills need passing evals and your approval. ✅ code, workflows and the merge gate · 🚧 first scheduled runs not yet observed ([#46](https://github.com/FarukValjevac/AI_Factory/issues/46))

- Every failure (failed eval task, red CI, review blocker, your override) is classified as knowledge, skill, overload or judgment with [`factory/templates/failure-triage.md`](factory/templates/failure-triage.md), which also says where the fix belongs. The Reviewer tags each blocker with its category. ✅
- **Agent Coach**, every Monday (workflow `Agent Coach`, or run it now from the Actions tab): collects the week's failed eval tasks, red CI runs, review blockers and decisions where you overrode the recommendation, then opens one pull request per fix, labelled `coach`, each citing the failures it fixes (`Failure: <id>`). It never merges. You get a Telegram digest with the PR links. Needs the same secrets as Step 2's hands-off runs. Locally: `npm run factory -- coach --dry-run` lists the failures it would work on. ✅ code and workflow · 🚧 first scheduled run not yet observed
- **Context Gardener**, every Monday after the Coach (workflow `Context Gardener`): code finds documented paths and commands that no longer exist, near-duplicate rules, and committed ablation verdicts (`evals/results/ablations/*/verdict.json`) saying a piece of context can go (`delete`, `was-hurting`; never the `protected` list in `factory/ablation.yml`). The gardener fixes them and reads the context for contradictions, which reach you as decision cards (`context_contradiction`). Everything lands in **one** pull request a week, labelled `gardener`, each change citing its finding (`Evidence: <id>`); the run is skipped if a gardener PR was already opened that week. Locally: `npm run factory -- garden --dry-run` lists the findings. ✅ code and workflow · 🚧 first scheduled run not yet observed
- **Merge gate** (check `Agent and skill gate` on every PR): a PR that changes `.claude/agents/`, `.claude/skills/` or `factory/golden-examples/` stays red until its description has
  - `Eval: evals/results/<run>/scorecard.md`: an eval run committed in the PR, scored against the baseline (`npm run eval -- run --name <run>`, then `npm run eval -- score <run> --against baseline-v1`). Red if the pass rate is worse, any task newly fails, or a security task fails. A deletion can cite an ablation verdict instead (`evals/results/ablations/<id>/verdict.json`, `delete` or `was-hurting`).
  - `Approval: docs/decisions/<file>.md`: your answer to an `agent_or_skill_change` card where you chose an option starting with "Approve" (`npm run factory -- decide <card.json>` logs it; commit the log).

  Any PR that makes the always-loaded context bigger also needs `Budget: <why>` (one in, one out). CI never runs the paid evals; it checks the evidence. Without paid branch protection the red check does not lock the merge button: the factory's merge flow refuses red CI. ✅

### Step 7: Keep track of your projects

[`factory/projects.yml`](factory/projects.yml) lists every project the factory works on: repo, local checkout, status (`planned`, `in_progress`, `paused`, `done`), current milestone and start date. ✅

- `npm run factory -- projects` (here, in this repo) shows each one with live numbers: jobs run, API-equivalent cost and the last job's result from the project's `.factory/runs/ledger.jsonl`, and open issues and pull requests on GitHub. `--json` for scripts. A project without a local checkout, or with GitHub unreachable, is still listed and says so.
- `npm run factory -- projects add <owner/repo> [--name n] [--path ../../app] [--status s] [--milestone m]` adds one (`--path` is relative to `factory/projects.yml`); `projects set <name> --status done --milestone "…"` updates it. Both keep the file's comments; commit the change.
- `factory init` registers the project itself when `FACTORY_REGISTER` points at this file, e.g. `FACTORY_REGISTER=~/…/AI_Factory/factory/projects.yml` before `/factory:init`. Without it, init says how to register.

## Developing the factory

Requires Node.js ≥ 22.

**Releasing to projects:** projects get roles, hooks and commands through the plugin, and `claude plugin update factory@ai-factory` only installs a **new version**. Bump `version` in `package.json`, `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json` (a test keeps them equal) with every change that ships in the plugin, then run the update in each project (`--scope project`).

```sh
npm ci
npm run check   # format, lint, typecheck, tests, context budgets: the same gates CI runs
```

| Command                              | What it does                                                  |
| ------------------------------------ | ------------------------------------------------------------- |
| `npm run format`                     | Format all files with Prettier                                |
| `npm run lint`                       | ESLint                                                        |
| `npm run typecheck`                  | `tsc --noEmit` (strict)                                       |
| `npm test`                           | Vitest                                                        |
| `npm run context:check -- --verbose` | Tokens per context file against `factory/context-budgets.yml` |

What runs automatically: **hooks** while editing (format, typecheck, block commits on `main`, block `.env*` and key files); **CI** on every PR (quality gates, context budgets, secret scan, dependency audit, PR guardrail, factory gate); **Dependabot** weekly. Set `ANTHROPIC_API_KEY` for exact token counts in `context:check`; otherwise it uses a conservative estimate.

## Documents

- [docs/PLAN.md](docs/PLAN.md): the v1 plan
- [docs/adr/](docs/adr/): architecture decisions (first one: [TypeScript as the first stack](docs/adr/0001-first-stack.md))

## Workflow

Every change starts as an issue, lives on its own branch (`<issue>-<slug>`), and lands through a pull request with a prefixed title (`feat:`, `fix:`, `docs:` …), `Closes #<n>` and green CI.
