# Using the AI Factory

The step-by-step guide for the person who runs the factory. ✅ = works today · 🚧 = planned, with the issue that delivers it. For an overview, see the [README](../README.md).

> **CI:** pull requests and pushes to main run the checks, the factory gate, the title guardrail and the security scan on GitHub Actions. The jobs that use your Claude plan (hands-off `factory`-label jobs, the weekly Coach and Gardener) start only by hand from the Actions tab, or from the terminal with `run-issue`, `coach` and `garden`.

## Step 1: One-time setup

|     | What you do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| a   | Install [Claude Code](https://code.claude.com) and log in with your claude.ai account                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅  |
| b   | Give the project you want built its factory home. Clone this repo once; then, from the project folder, `node <AI_Factory>/factory/bin/factory.mjs init` (or here: `npm run factory -- init --project <path>`). It creates `~/.local/share/ai-factory/projects/<name>/` (`FACTORY_HOME` overrides; `factory home` prints it) with the decision policy, caps and budgets and templates, and registers the project; tune them there. **Nothing of the factory goes into the project** (hard rule, lesson 42): no files, settings, ignore lines, notes, decision logs, commit or branch words, PR or issue texts. The only project change is a neutral `skills/` folder. For the interactive `/factory:*` commands install the plugin at **user** scope (`/plugin marketplace add FarukValjevac/AI_Factory`, `/plugin install factory@ai-factory`, choose user scope), never project scope: that writes `.claude/settings.json` into the project | ✅  |
| c   | Connect Telegram: create two bots with @BotFather and follow [docs/telegram.md](telegram.md) (about 10 minutes; you enter the tokens yourself, never in chat)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅  |
| d   | For hands-off runs from GitHub: run `claude setup-token` (uses your Claude subscription, no API credits), then `gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo <you>/<repo>` and paste the token at its prompt. An `ANTHROPIC_API_KEY` secret works instead if you have API credits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅  |
| e   | Optional, recommended: add the owner's skills. Claude Code offers to install them the first time you open the repo; or run `claude plugin marketplace add FarukValjevac/agent-skills`, then `claude plugin install github-story-to-merge@faruk-agent-skills` and `claude plugin install agents-md-from-codebase@faruk-agent-skills`, plus `claude plugin install engineering-standards@faruk-agent-skills` (testing, security and TypeScript standards the roles rely on)                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅  |

**Your Mac stays awake while the factory works.** On macOS, long commands (`run-issue`, `listen`, `coach`, `garden`, `selfcheck`, `acceptance`, and the eval `run`, `trial`, `ablate`) start `caffeinate` for as long as they run, so the Mac does not go to sleep, also on battery. Closing the lid still sleeps a laptop unless it is on power with an external display. `FACTORY_ALLOW_SLEEP=1` turns it off.

## Step 2: Give the factory a job

**First, the kickoff.** Before a project's first job you settle its formalities: purpose and users, stack, platforms, hosting, login, data protection, languages, money, design, budget, quality bar, what needs your approval, and license. Run `/factory:kickoff` in the project (the session asks you, four questions at a time, each with a recommendation), or `node <AI_Factory>/factory/bin/factory.mjs kickoff` to get each question as a Telegram decision card. Answers land in `kickoff.md` in the project's factory home (nothing to commit); put the budget answer into the home's `activation.yml`. Running it again asks only what is still open; a timeout or _Later_ pauses (exit 5) and never picks for you. `kickoff --list` prints the open questions; `kickoff-answer <id> "<answer>"` records one. Edit `templates/kickoff.yml` in the home to change the questions for a project. Until every question has an answer, `run-issue` starts nothing: it tells you on Telegram (never on the issue) and exits `6` (`needs_kickoff`). ✅

Pick one of two ways:

- **From your laptop or phone (interactive):** in your project, `/factory:start <request>`, e.g. `/factory:start add CSV export to the invoices page`. The session becomes the Lead: it writes a spec and a plan, then delegates to `factory:implementer`, `factory:reviewer` and `factory:clerk`. For Telegram, start Claude Code with `--channels plugin:telegram@claude-plugins-official` first. Inside this repo, `claude --agent lead` does the same. ✅
- **From GitHub (hands-off):** open an issue describing what you want and add the `factory` label. A GitHub Action works it headless and comments on the issue: the pull request link, or why it paused or stopped. Only you (the repo owner) can start a run. ✅ in this repo, once these repository secrets exist: `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY` (required), `FACTORY_TELEGRAM_BOT_TOKEN` and `FACTORY_TELEGRAM_OWNER_ID` (for decisions), `FACTORY_GH_TOKEN` (a fine-grained token, so CI runs on the factory's pull requests). 🚧 not for other projects: a workflow file in a project would show the factory there; run their jobs from your machine (next line)
- **From the terminal, same flow:** `node <AI_Factory>/factory/bin/factory.mjs --project <path> run-issue <n>` (or run it inside the project folder without `--project`; here also `npm run factory -- run-issue <n>`). The job loads the factory with `--plugin-dir <AI_Factory>`, so roles and hooks come from this checkout, not from the project; it may write its notes (spec, plan, reviews, cards) only to `jobs/<issue>/` in the home and gets `FACTORY_HOME` and `FACTORY_CLI`. Nothing about the job is posted to GitHub. ✅
- **Invisible factory:** every role is told the rule, the Reviewer blocks any factory mention, and a hook (`guard-hygiene`) refuses `git commit`/`tag`/branch creation and `gh pr`/`issue`/`repo` writes whose text (or message file) mentions the factory, its roles, notes, cards or Telegram, and Write/Edit of project files that name the factory. It is off in this repo and in the factory homes. ✅
- **Moving an older project out:** projects set up before 0.6.0 carry `factory/`, `.factory/` and factory decision logs in `docs/decisions/`. `node <AI_Factory>/factory/bin/factory.mjs --project <path> migrate-out` copies them into the home, verifies every copy and lists what to remove from the repository and which files to edit (ignore lines, plugin settings); removing and committing is yours. Run `init` afterwards. ✅
- **Project skills:** `factory init` keeps a project's skills in `skills/<name>/SKILL.md` and links `.claude/skills` to that folder. Claude Code loads them through the link, and headless jobs can create and improve them: Claude Code refuses writes inside `.claude/` in headless runs, even with allow rules. A project that already has a real `.claude/skills` folder is told how to move it. ✅
- **Debugging and review habits** (0.7.0): the Implementer uses the `debugging` skill on a failing test or bug (root cause first, a failing test before the fix, stops after 3 failed fixes and hands back to the Lead, who asks you with a card) and `handling-review` on a revision (checks each finding against the code, pushes back with evidence instead of agreeing by default). Both claim "passes" only with a command's output from the same turn. Adapted from [obra/superpowers](https://github.com/obra/superpowers) (MIT). ✅
- **Usage discipline** (0.8.0): the Lead runs helpers in parallel only on tasks with different files (never two on the same files, ports or database), stops each helper, server and container when its task ends, and never ends its turn while a subagent runs. The Implementer and Reviewer use a command or grep before reading whole files, load a skill only for its own task and do not re-run a check that already passed without a change. ✅
- **Cards from jobs:** jobs may run the factory CLI's `decide`, `notify` and `log-decision`, so a job's question reaches you on Telegram and the job pauses until you answer. ✅
- **Merges inside a job:** a job may merge its task pull requests into its own integration branch (`gh pr merge`), never into the default branch: the guard blocks that, and the owner or operator merges the final pull request after the job. ✅
- **Commands a job may run:** a fixed safe list (tests, lint, git, `gh pr`); a project adds its own in the home's `activation.yml` → `jobs.extra_allowed_tools`, e.g. `"Bash(npm install *)"` for a new app that adds dependencies. Anything else is denied in a headless run. ✅
- **Finished means a pull request:** a job ends when the Lead ends its turn, so the job prompt tells the Lead to wait for every sub-agent first. A run that ends cleanly without its final pull request is `incomplete` and is resumed within the retries; the watchdog's finished line says so. ✅
- **Clean up after a job:** after every run, also a failed one, the runner removes the compose projects (containers, volumes, networks) that job helpers started during the run in worktrees or other folders inside the project, with `docker compose -p <name> down -v`; the project's own stack at its root and every compose project outside it stay. Without docker it skips this. It also checks the main checkout: when it is not clean on the default branch, the result and your Telegram message start with a warning; nothing is reset or deleted. ✅
- **No Telegram in a headless job:** when the Lead needs a decision, `decide` marks the job paused, so the job ends `paused`, never `done`; the summary on stdout says why. ✅
- **Budgets:** the home's `activation.yml` → `budgets` (per job, per day, retries). Amounts are **API-equivalent cost**: what the run would cost at API prices. On a subscription nothing is billed per token; the figure measures how much of your plan's usage a job takes. A job stops when it hits its budget; the check runs after each model call, so it can overshoot by one call. Spend is recorded in `runs/ledger.jsonl` in the home.
- **Acceptance criteria get ticked:** when the issue has checkboxes, the job writes `criteria.json` in its notes (met or not, with the test or reason). After a finished run the runner ticks the met ones in the issue, comments on the unmet ones in plain words (no factory mention) and lists them in the summary you get; a missing report is listed too. ✅
- **What a run reports:** `run-issue` prints a JSON result on stdout (`issue`, `status`, `attempts`, `costUsd`, `summary`, `pullRequest`, `cacheBreaks`) and tells you on Telegram (nothing about the factory is posted to the project). The status sets the exit code; in GitHub Actions any exit other than `0` shows the workflow run as failed; the message and the status say why:

  | Status              | Exit | Meaning                                                                                                                                                                                                                                                                                                                      | What to do                                                                                                                                                                                         |
  | ------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `done`              | 0    | The run finished and its pull request into the default branch (open or merged, body closing the issue) exists. The message links it                                                                                                                                                                                          | Review the pull request (Step 4)                                                                                                                                                                   |
  | `incomplete`        | 7    | The run ended cleanly but no such pull request exists, e.g. the Lead ended its turn with sub-agents still working. The runner resumes it within `budgets.max_retries`, telling the next attempt to continue from the branch state; this status means the retries ran out (or GitHub could not be read, which is not retried) | Read the summary and the last `attempt-<n>.jsonl`; re-run `run-issue <n>` to continue from the branches                                                                                            |
  | `paused`            | 5    | Stopped: a decision card got no answer in time (or _Later_), or the run needed approval but Telegram is not configured or the approval bridge failed. The message always says "waiting for your answer on Telegram"; the cause is the line that starts with `Paused` in the last `attempt-<n>.jsonl`. Nothing resumes it     | Re-run the job and answer the new card while it is open (Step 3). If no card arrived, set up Telegram ([docs/telegram.md](telegram.md)) first                                                      |
  | `budget_exceeded`   | 1    | Stopped at `budgets.job_max_usd`, or at what was left of today's budget                                                                                                                                                                                                                                                      | Check the logs for where the money went; split the issue or raise the budget in the home's `activation.yml`                                                                                        |
  | `refused_daily_cap` | 1    | Not started: `budgets.daily_max_usd` is already spent today                                                                                                                                                                                                                                                                  | Re-run after midnight UTC, or raise the cap in the home's `activation.yml`                                                                                                                         |
  | `failed`            | 1    | Crashed on every attempt (`1 + budgets.max_retries` in total)                                                                                                                                                                                                                                                                | Read the end of the last `attempt-<n>.jsonl` (e.g. an expired token or an API error); if it is empty, read the command's stderr (in Actions, the _Run the job_ step log). Fix the cause and re-run |

  To re-run, remove the `factory` label and add it again, or run `run-issue <n>` again. Exit code `2` means the issue number was missing or invalid. Exit `1` with nothing on stdout means the command itself failed (e.g. `gh` not logged in); read stderr.

- **Logs:** each started run writes `runs/<issue>-<timestamp>/` in the home with `attempt-<n>.jsonl` (the raw Claude stream of each attempt) and `usage.jsonl` (per-call usage); spend goes to `runs/ledger.jsonl` there. 🚧 The label workflow of this repo still uploads `.factory/runs/`; it moves to the home when Actions come back ([#152](https://github.com/FarukValjevac/AI_Factory/issues/152)).

## Step 3: Answer decisions on your phone

The factory sends a Telegram card only when the home's `decisions.yml` says the decision is yours (scope, architecture, new dependencies, spending, merging, deploying). Each card has options, a recommendation and often a diagram. Tap an option, or _Discuss_ to reply in text. No answer means the work pauses; it never picks for you. Every answer is logged in `decision-log/` in the project's factory home, never in the project. ✅ (after Step 1c; without Telegram the Lead asks in the terminal instead)

- **Talk to the factory from Telegram (hub):** run `node <AI_Factory>/factory/bin/factory.mjs listen` on the machine where Claude Code runs (keep it running, e.g. `nohup … &`). It is then the only program that reads the decision bot; decision cards read its spool. ✅
  - Any text you send goes to the Claude session as a prompt (printed as `PROMPT <id> "<text>"`; the session watches the hub's output and runs `factory inbox-ack <id>` when it picks one up). The bot confirms with "📥 Passed to Claude".
  - `/usage`: Claude Code's usage (session and week, reset times). `/status`: the projects in `factory/projects.yml`. `/jobs`: running jobs (project, issue, minutes running, spend of its cap, attempt, last activity). `/help`.
  - Alerts without asking: session or weekly usage at 90 % and 100 % (checked every 20 minutes), a message nobody picked up within 5 minutes (the session stopped or is stuck), and every job that ends `failed` or `budget_exceeded`.
  - **Watchdog** (inside the hub, every 5 minutes, no AI, reads only; nothing is written to a project): for every project in the register it watches the jobs and tells you once per finding. ✅
    - **Stuck:** a running job's log has not grown for 20 minutes (not while one of its decision cards waits for you). **Died:** the job's process is gone but it never finished.
    - **Loop:** the same tool call (same input) 5 times among the job's last 40 calls. **Cap:** the job has spent 80 % of its cap. **Cache break:** a conversation in the job pays cache writes without reading the cache.
    - **Question:** a decision card unanswered for 1 hour (one reminder). **Collision:** two open pull requests into the default branch change the same files (task pull requests into a job's own branch overlap by design and are not reported). **Finished:** a job ended (the job itself sends you the result).
    - Stuck, died, loop, cap, collision and finished also print `WAKE <project> <kind> <detail>` in the hub log, so a steering session can wake on events instead of polling. Already-sent alerts are remembered in `watchdog.json` in the hub's folder.
    - 🚧 Starting a fresh headless steering session per `WAKE` line (optional follow-up).
  - Files: `~/.local/state/ai-factory/telegram/` (or `FACTORY_TELEGRAM_SPOOL`), readable only by you.
- **Links:** every `#123`, `Repo#123` or `owner/repo#123` in a card or FYI is a link to that issue or pull request. ✅
- **Design questions** (`design_choice`) come with a picture per option, e.g. a screenshot of each variant, sent above the card. A design card without an example for every option is refused before anything is sent. Cards add pictures with `examples: [{ "option": 0, "image": "docs/design/a.png", "note": "…" }]` (png, jpg or webp inside the project). ✅

In headless runs (no terminal), anything the run is not allowed to do on its own (deleting data, pushing to main or merging, installing a package, deploying) also arrives as a card. A harmless command that is merely missing from the allowlist is refused without asking you, and the agent rephrases it: **Allow** or **Deny**. Silence pauses the run. ✅ pausing · 🚧 answering from the phone needs the decision bot ([#21](https://github.com/FarukValjevac/AI_Factory/issues/21)) A headless job also cannot change its own guards: hooks, settings, the factory CLI, and in the home anything but its notes (`decisions.yml`, the budgets in `activation.yml`, `kickoff.md`, the ledger). Switching to another branch does not help it either: the job keeps the hooks it started with. When an issue is about the factory itself, run it with `FACTORY_SELF_EDIT=1`. ✅

## Step 4: Review and merge

The Implementer opens a pull request, CI runs every gate, and the Reviewer checks the diff against the spec. ✅ gates and PR flow · 🚧 agents [#8](https://github.com/FarukValjevac/AI_Factory/issues/8)

**Final acceptance, no operator session needed** ✅: when a headless job (`run-issue`) has opened its final pull request, the runner checks it again on a fresh copy of the pull request's head: the project's check command (`jobs.final_check` in the home's `activation.yml`, e.g. `npm run -s test`; unset: skipped), the hidden scenarios the change touches, and the acceptance criteria the job reported. Then, by the home's `decisions.yml` event `merge_to_main`:

- `ask`: you get **one merge card** with the evidence (tests, hidden scenarios, criteria, job cost) and a recommendation; _Merge_ squash-merges it, no answer pauses and nothing is merged.
- `fyi` or `never`: it merges on its own **only when everything passed**; otherwise it stays open and you get a message with the evidence.

Every check leaves its evidence in the home: the test log and `final-acceptance.json` in `runs/<issue>-acceptance-<time>/`, the scenario logs in the holdout's `runs/`, and the job's `criteria.json`. `run-issue <n> --no-accept` skips this. The result JSON carries `acceptance` (`passed`, `merged`, `evidence`, `decision`).

## Step 5: Check how good the factory is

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

**New roles join only on evidence** ✅: a new role starts under `trials` in `factory/activation.yml`, where the Lead never uses it. `npm run eval -- trial <role>` runs the same tasks with and without it and recommends keep only if the pass rate rises or your decisions per task fall beyond noise, nothing gets worse, and cost per task rises by at most 20 %. You get the keep/drop question as a decision card; your answer is logged in `docs/decisions/`. Protocol: [docs/adding-roles.md](adding-roles.md). Add `--dry-run` to check the wiring without using your plan.

A task the model never started (no output, 0 turns) is retried once; if it still does not start, the scorecard lists it under _Not started_ and leaves it out of every number, and `--resume` runs it again. If your plan's usage limit is reached mid-run, the run stops instead of scoring tasks the model never worked on; rerun later with the same `--name` and `--resume`. Results and `scorecard.md` land in `evals/results/<run>/`, with a per-call usage log per task (`<task>.usage.jsonl`: role, model, effort, tokens, cost). The scorecard shows cost by role and any cache breaks; `npm run factory -- usage-check <log>` sends you a Telegram FYI when a conversation stopped reading the cache. The committed baseline is `evals/results/baseline-v1` (20/20 passed, $0.82 per task API-equivalent; known weaknesses in its `NOTES.md`). ✅

**Hard subset** ✅: the 20 original tasks are at the ceiling (100 %), so an ablation or role trial there can only show harm. The tasks `h01`-`h08` are harder (multi-file features, a spec that implies more than it says, a bug far from its symptom, a refactor across 8 files, untrusted input, a performance limit) and are meant to pass only partly. Use them for ablations and trials: `npm run eval -- trial <role> h --reps 3`.

**Do the checks catch real bugs?** ✅ `npm run factory -- selfcheck --project <path>` plants known defects (a flipped comparison, a dropped write, an off-by-one) one at a time in a throwaway copy of the project's committed tree and runs its check command. A defect the check still passes is an escape: a gap in the tests to close before trusting a green result. No model calls. The project is never touched; the defects live in the home's `selfcheck.yml`:

```yaml
check: npm run -s test # must pass on the clean tree
timeout_seconds: 600 # a timeout counts as caught
link: [node_modules] # linked from the checkout, not copied
defects:
  - id: settle-flip
    file: src/lib/settle.ts
    find: "balance > 0" # exact text, exactly once in the file
    replace: "balance >= 0"
    why: a member with a zero balance is asked to pay
```

Each defect must change what the code does: one that only removes a shortcut (a filter a later step repeats) escapes without showing a gap, so check each escape before writing a test for it. It prints `{"status","caught","escaped"}` and exits 0 when every defect is caught, 8 when one escapes, 2 when the clean check is red or a defect cannot be planted.

**Does a finished job meet the product's intent?** ✅ Hidden acceptance scenarios are test files the building roles never see, so they cannot write the code to the test. They live outside the project and outside the home, in `~/.local/share/ai-factory/holdout/<project>/` (`FACTORY_HOLDOUTS` overrides the base), and the `guard-holdout` hook blocks every read, search, edit or command that reaches that folder. Write them yourself, or in a separate session that is not working on the project, from the product description and the kickoff answers. `scenarios.yml` there lists them:

```yaml
link: [node_modules]
scenarios:
  - id: settle-clears-balances
    why: after paying every suggested transfer, everyone is even # the intent, safe to show
    touches: ["src/lib/settle/**", "src/lib/expenses/**"] # runs when the change touches these
    files: { settle-clears.test.ts: src/holdout/settle-clears.test.ts } # holdout file -> place in the copy
    command: npx vitest run src/holdout
    timeout_seconds: 300
```

After a job, `npm run factory -- acceptance --project <path> [--ref <branch>] [--base main] [--all]` copies the committed result to a temp folder, adds the scenarios whose `touches` match the files the change touched, runs them and prints only a verdict per scenario (`id`, `why`, passed). The full output stays in the holdout's `runs/` as evidence. Exit 0 when all pass or none applies, 9 when one fails, 2 on a setup error. No model calls. Known gap until jobs run in containers ([#259](https://github.com/FarukValjevac/AI_Factory/issues/259)): a script a job writes and runs could still read the folder.

## Step 6: Let it improve

Once a week the Agent Coach turns failures into fixes and the Context Gardener trims stale context. Both open pull requests; changes to agents and skills need passing evals and your approval. ✅ code, workflows and the merge gate · 🚧 first scheduled runs not yet observed ([#46](https://github.com/FarukValjevac/AI_Factory/issues/46))

**Schedule it on your machine** ✅: `npm run factory -- schedule install` runs the Coach and then the Gardener every Monday at 07:00 local time with your Claude Code login (launchd on macOS; a run missed while the Mac slept starts when it wakes). No repository secret needed, and they use your plan only once a week. `schedule status` shows whether it is installed, `schedule remove` takes it away; the log is `~/.local/state/ai-factory/weekly/weekly.log`. On Linux it prints a crontab line to add. The GitHub workflows below stay manual-only so they never use your plan unasked.

- Every failure (failed eval task, red CI, review blocker, your override) is classified as knowledge, skill, overload or judgment with [`factory/templates/failure-triage.md`](../factory/templates/failure-triage.md), which also says where the fix belongs. The Reviewer tags each blocker with its category. ✅
- **Agent Coach**, every Monday (workflow `Agent Coach`, or run it now from the Actions tab): collects the week's failed eval tasks, red CI runs, review blockers and decisions where you overrode the recommendation, then opens one pull request per fix, labelled `coach`, each citing the failures it fixes (`Failure: <id>`). It never merges. You get a Telegram digest with the PR links. Needs the same secrets as Step 2's hands-off runs. Locally: `npm run factory -- coach --dry-run` lists the failures it would work on. ✅ code and workflow · 🚧 first scheduled run not yet observed
- **Context Gardener**, every Monday after the Coach (workflow `Context Gardener`): code finds documented paths and commands that no longer exist, near-duplicate rules, and committed ablation verdicts (`evals/results/ablations/*/verdict.json`) saying a piece of context can go (`delete`, `was-hurting`; never the `protected` list in `factory/ablation.yml`). The gardener fixes them and reads the context for contradictions, which reach you as decision cards (`context_contradiction`). Everything lands in **one** pull request a week, labelled `gardener`, each change citing its finding (`Evidence: <id>`); the run is skipped if a gardener PR was already opened that week. Locally: `npm run factory -- garden --dry-run` lists the findings. ✅ code and workflow · 🚧 first scheduled run not yet observed
- **Merge gate** (check `Agent and skill gate` on every PR): a PR that changes `.claude/agents/`, `.claude/skills/` or `factory/golden-examples/` stays red until its description has
  - `Eval: evals/results/<run>/scorecard.md`: an eval run committed in the PR, scored against the baseline (`npm run eval -- run --name <run>`, then `npm run eval -- score <run> --against baseline-v1`). Red if the pass rate is worse, any task newly fails, or a security task fails. A deletion can cite an ablation verdict instead (`evals/results/ablations/<id>/verdict.json`, `delete` or `was-hurting`).
  - `Approval: docs/decisions/<file>.md`: your answer to an `agent_or_skill_change` card where you chose an option starting with "Approve" (`npm run factory -- decide <card.json>` logs it in the home's `decision-log/`; copy it to `docs/decisions/` here without your user id).

  Any PR that makes the always-loaded context bigger also needs `Budget: <why>` (one in, one out). CI never runs the paid evals; it checks the evidence. Without paid branch protection the red check does not lock the merge button: the factory's merge flow refuses red CI. ✅

### The agent library

Every agent the factory ever made is kept in the library and never deleted: reviewed ones in [factory/agent-library/](../factory/agent-library/), ones that jobs created in `~/.local/share/ai-factory/agent-library/`. Only the core team and the library agents a project names in its activation are loaded. `factory agents list` shows them, `agents search <words>` finds one, `agents show <name>` prints it, `agents add <agent.md>` saves a new one (an existing name is refused).

## Step 7: Keep track of your projects

[`factory/projects.yml`](../factory/projects.yml) lists every project the factory works on: repo, local checkout, status (`planned`, `in_progress`, `paused`, `done`), current milestone and start date. ✅

- `npm run factory -- projects` (here, in this repo) shows each one with live numbers: jobs run, API-equivalent cost and the last job's result from `runs/ledger.jsonl` in the project's home, and open issues and pull requests on GitHub. `--json` for scripts. A project without a home, or with GitHub unreachable, is still listed and says so.
- `npm run factory -- projects add <owner/repo> [--name n] [--path ../../app] [--status s] [--milestone m]` adds one (`--path` is relative to `factory/projects.yml`); `projects set <name> --status done --milestone "…"` updates it. Both keep the file's comments; commit the change.
- `factory init` registers the project in this file (`FACTORY_REGISTER` points it elsewhere); the name it gets there is the name of its home.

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

- [PLAN.md](PLAN.md): the v1 plan
- [v1-acceptance.md](v1-acceptance.md): is v1 proven? The showcase app, decisions, cost stability and failures
- [adr/](adr/): architecture decisions (first one: [TypeScript as the first stack](adr/0001-first-stack.md))

## Workflow

Every change starts as an issue, lives on its own branch (`<issue>-<slug>`), and lands through a pull request with a prefixed title (`feat:`, `fix:`, `docs:` …), `Closes #<n>` and green CI.
