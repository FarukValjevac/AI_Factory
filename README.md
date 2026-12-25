# AI Factory

**A team of AI agents that turns a product request into a tested app.**

One entry orchestrator, today Claude Code, plans the work and hands it to the other roles. Checks that run as code decide whether the work is done. Decisions that belong to the owner (money, accounts, security, deletions, releases) go to the owner, in the session or as Telegram cards on the phone, and wait for an answer. Technical questions the factory answers itself, logs as its own decision and reports.

> **Status:** in use since version 1.0, on a computer and in Claude cloud sessions. It has built one app end to end and works on a second project and on itself, all by one owner. Nobody else has installed it yet, as far as I know: if you try it, [tell me what broke](https://github.com/FarukValjevac/AI_Factory/issues/493). [LIMITATIONS.md](LIMITATIONS.md) lists what does not work yet, [ROADMAP.md](ROADMAP.md) shows where it is going. Work is tracked on the [project board](https://github.com/users/FarukValjevac/projects/16) and in [issues](https://github.com/FarukValjevac/AI_Factory/issues).

```
request ─▶ kickoff ─▶ audit (existing code) ─▶ spec + plan ─▶ implement ─▶ review ─▶ pull request
              │                │                                              │
              └──────── owner decides: formalities, findings, merges ────────┘
```

## What it can do today

### How a job runs

| Feature                    | What it does                                                                                                                                                                                                                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Kickoff checklist**      | Before a project's first job it asks the formalities (purpose, stack, hosting, data protection, budget, quality bar, approvals, licence). No job starts until each has an answer.                                                                                                  |
| **Audit of existing code** | Taking over a repository starts with cheap checks (tests, lint, dependencies, secrets, CI), then a small model review of what they cannot judge. The owner picks which findings become issues.                                                                                     |
| **Four roles**             | The Lead plans the change and where it belongs, and delegates. Implementers write code and tests and reuse what exists. A Reviewer with a clean context checks the diff against the request, its design and its safety. A Clerk turns questions into decision cards.               |
| **Headless jobs**          | `run-issue <n>` works a GitHub issue without a terminal session and ends with a pull request, or says why it paused or stopped.                                                                                                                                                    |
| **Parallel work**          | Tasks that touch different files run at the same time, each in its own git worktree.                                                                                                                                                                                               |
| **CI required**            | Every project needs CI that runs its checks on each pull request. If it is missing or paused, the audit lists it first and the next job sets it up first.                                                                                                                          |
| **Gates that hold**        | Scripts run the checks before a review, and merge only with green CI, an approving review of exactly this change and your yes where you want one.                                                                                                                                  |
| **Check depth**            | Light tasks (docs, renames, tests) skip the independent review; risky ones (auth, money, secrets, data) get every check.                                                                                                                                                           |
| **Review loop**            | Blockers go back to the Implementer, who verifies each finding instead of agreeing by default. At most two full reviews; after that each remaining fix comes with its own test, an open blocker or a changed design needs another review.                                          |
| **Done means done**        | A job is `done` only when its pull request exists; a job that ends without one is resumed. Worktrees, branches and containers are cleaned up afterwards.                                                                                                                           |
| **Cloud sessions**         | `/factory:run` and `/factory:start` do whole jobs in a Claude cloud session, with your computer off. A project moves between the cloud and a computer with `/factory:move` ([guide](docs/cloud-sessions.md)).                                                                      |
| **Queue and containers**   | `queue add <issue>` queues an issue; `worker` runs queued jobs, each in a fresh container of the runner image, removed afterwards. Priorities, fair share across products, never two jobs on one repository ([simulation](docs/queue-simulation.md)). Not yet run with a real job. |
| **Jobs on a server**       | `worker --host <server>` runs the same containers on a rented server over SSH, secrets kept in a file there ([guide](docs/ssh-worker.md)). Tested with a stubbed `ssh`, not yet on a real server.                                                                                  |
| **Previews**               | `preview` starts the built app on this machine after you approve a `deploy` card, and prints its URL; `preview --stop` tears it down ([previews](docs/previews.md)).                                                                                                               |

### Decisions and the phone

Telegram is optional and can be switched off and on (`factory telegram off`). Without it, questions come in the session, which also works from the Claude app for cloud sessions.

| Feature             | What it does                                                                                                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Decision cards**  | Options, a recommendation, often a diagram or a screenshot per option. No answer pauses the work.                                                                                               |
| **Decision policy** | Per project, hand kinds of decisions to the factory; deploys, data deletion and security exceptions always ask you. Several open cards arrive as one message. [More](docs/decision-policies.md) |
| **Telegram hub**    | `/usage`, `/status` and `/jobs`; any other message goes to your newest open session as a prompt. Every session listens by itself. Voice notes work too.                                         |
| **Watchdog**        | Reports stuck, dead and looping jobs, a job near its cap, cache breaks, unanswered cards and conflicting pull requests.                                                                         |

### Models and cost

| Feature                     | What it does                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Caching and usage log**   | Shared instructions stay identical between runs, so the model reads them from the cache. Every call is logged with its tokens and cost.                                                                                                                                                                                                                                          |
| **Budgets**                 | A cap per job and per day and a number of retries; a job stops at its cap. No job starts when your subscription's session or week limit is nearly used up (90% by default); it waits and goes on by itself after the reset.                                                                                                                                                      |
| **One model gateway**       | Your coding agent's own models do the work, on the subscription you already have: strong, mid or cheap per kind of task. [OpenRouter](https://openrouter.ai) is optional, for free models and voice, and a filter keeps code and secrets away from models that may train on them.                                                                                                |
| **Delegate**                | `delegate <capability>` hands a small task to the right level of your agent. On job log summaries the cheap model matched the large one for a fraction of the cost.                                                                                                                                                                                                              |
| **Images and voice**        | Describe a screenshot with your agent. Voice messages to the bot are optional: they need a paid transcription model, so they are off until you set `FACTORY_VOICE=1`.                                                                                                                                                                                                            |
| **Model scorecards**        | Eval sets per capability (summaries, translations) write scores into the registry; contributors can run them on their own key.                                                                                                                                                                                                                                                   |
| **Open models on your GPU** | Optional: a local server (Ollama, vLLM, LM Studio) becomes a free, private provider, and a kit measures it against the APIs with a [break-even report](docs/self-hosting-benchmark.md).                                                                                                                                                                                          |
| **Other orchestrators**     | Experimental adapters run eval tasks and a project's jobs (`orchestrator` in its activation) with the [Codex CLI](https://github.com/openai/codex) or [OpenCode](https://opencode.ai) on any OpenRouter model ([what they lack](docs/agent-runtimes.md)). `factory init` sets the agent it runs in, and levels written as `strong`, `mid` or `cheap` become that agent's models. |

### Quality and safety

| Feature                       | What it does                                                                                                                                                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Learns every week**         | On the owner's machine once a week, in the background when the factory starts: the Agent Coach turns the week's failures into fix pull requests, the Context Gardener removes stale or duplicate context. Neither merges. |
| **Notes what holds it up**    | Refusals, repeated failures and long waits are noted outside the project. What keeps coming back can become an issue here, after you agree and without anything of your project in it.                                    |
| **Eval gate**                 | A change to an agent or a skill needs an eval run no worse than the baseline, and the owner's approval, before it merges.                                                                                                 |
| **Invisible factory**         | Nothing of the factory goes into the projects it builds (files, commits, branches, issues, pull requests); a hook refuses it.                                                                                             |
| **Guards as code**            | Hooks block commits and pushes on the default branch, force pushes, and reading secrets.                                                                                                                                  |
| **Guards a job cannot touch** | In a container the job's hooks and policy are mounted read-only and the factory belongs to another user; a CI test shows a job that tries to edit them fails.                                                             |
| **Project register**          | Every project with its status, milestone, jobs, spend and open pull requests.                                                                                                                                             |
| **State database**            | Jobs, costs and decisions of every project in one SQLite file, imported from each home's files: `db summary` for a cross-project view, `db backup` for a copy.                                                            |

## Proof

[**sharexp**](https://github.com/FarukValjevac/sharexp) is a shared-expenses web app the factory built end to end:

- 7 milestones (M0 to M6), about 620 unit tests and 70 browser tests
- built on a regular Claude subscription, with no pay-per-use API costs
- over 95% of what the agents read came from the cache

Its repository shows the history of how the agents worked.

[**TerLLM**](https://github.com/FarukValjevac/TerLLM), a coding agent for the terminal that runs on free models, shows the other case: a project that already existed. Everything up to version 0.5.0 was built without the factory; the factory now works on its open issues.

## What I learned: every extra check has to earn its cost

I built the factory by adding: another role, another review round, one more rule, because more checking felt safer. Then I measured a day of its work on this repository, ten reviewed tasks, and saw that much of it cost time and tokens and found almost nothing:

- **The first two reviews do the work.** They found 42 of the 43 serious problems. The 14 later reviews together found one.
- **Long conversations are the hidden cost.** An agent pays for everything said before at every step. In the one job I could cost in full, writing the code, reviews and plans was 28% of the cost; storing and rereading conversations was the rest.
- **Roles nobody calls are not free.** In all my logged runs two roles, the spec writer and the Clerk, were practically never used, yet they had to be described, tested and kept in step with everything else.

So I slim down one step at a time, starting with what costs most and is easiest to undo. Since version 1.7.0 every issue is meant to get a fresh conversation that goes on from written notes, and a task gets at most two full reviews; a third one only when a blocker was still open or the design changed. In my own projects I also try to start the factory only for risky work, such as sign-in, personal data, payments and releases. Smaller changes are made without it: tests, one independent review and green checks.

I did not cut what catches mistakes: the tests, a reviewer who did not write the code, green checks before every merge, and the hooks that block risky commands.

This is a trial, and ten tasks are a small sample. Over the next issues I compare time, tokens and problems found late. If quality drops, the routine third review comes back. What I would tell anyone building an agent team: **measure what each part catches, and keep the parts that earn their cost.**

## Where it is going

Many products built in parallel by many agents, steered through one entry orchestrator. The coding agent you already pay for does the work, today Claude Code: its cheap model where that is enough, its strong one where it is needed, measured on eval sets instead of guessed. People with their own GPU can plug in open-weight models. Details: [ROADMAP.md](ROADMAP.md).

## Install

On macOS or Linux you need:

| Tool                                   | Version         | Why                                                                                                           |
| -------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------- |
| [Claude Code](https://code.claude.com) | current         | Runs the agents. Logged in with your subscription                                                             |
| [Node.js](https://nodejs.org)          | 22.13 or newer  | Runs the factory and its safety guards. Claude Code does not bring it along                                   |
| [GitHub CLI](https://cli.github.com)   | 2.72 or newer   | Reads issues, opens pull requests. Logged in with `gh auth login`. Some Linux distributions ship an older one |
| Git                                    | any current one | Your project is a Git repository with a GitHub remote named `origin`                                          |

`/factory:init` tells you what is still missing.

**As a Claude Code plugin**, to work from a session:

```text
/plugin marketplace add FarukValjevac/AI_Factory
/plugin install factory@ai-factory
```

Then everything runs from the Claude session, in the project's folder:

| Command                          | What it does                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------------- |
| `/factory:init`                  | Creates the project's settings, outside the repository. Once per project                          |
| `/factory:kickoff`               | Asks what the project needs: users, stack, budget, what you want to approve. Audits existing code |
| `/factory:start <request>`       | Plans, builds and reviews what you describe, and opens a pull request                             |
| `/factory:run [numbers]`         | Works through your open issues one after another, all or the given ones. Goes on where it stopped |
| `/factory:move out`, `in <file>` | Moves the project's settings and notes to another place: from the cloud to a computer or back     |
| `/factory:audit`                 | Checks the project's health and lets you pick which findings become issues. Changes no code       |
| `/factory:selfcheck`             | Plants known bugs in a throwaway copy to see whether your tests catch them. Changes no code       |

Projects that never ran `/factory:init` are left alone: the hooks do nothing there, so the plugin can stay on for your whole account.

To always have the newest version, switch auto-update on once: `/plugin`, **Marketplaces**, `ai-factory`, **Enable auto-update** (Claude Code leaves it off for plugins from GitHub). A project's settings follow new defaults by themselves; what you changed stays.

**With Homebrew**, for the terminal and headless jobs:

```sh
brew install FarukValjevac/tap/ai-factory
ai-factory --project <path> init
ai-factory --project <path> kickoff        # answer the kickoff questions
ai-factory --project <path> run-issue <n>  # work issue <n> headless
```

**From source**, to contribute (Node.js ≥ 22.13):

```sh
git clone https://github.com/FarukValjevac/AI_Factory && cd AI_Factory
npm ci && npm run check                    # format, lint, typecheck, tests, context budgets
npm run factory -- --project <path> init   # every ai-factory command works as npm run factory -- <command>
```

Telegram is optional, set up once for all projects and sessions: [docs/telegram.md](docs/telegram.md) (about 10 minutes). Everything else: [docs/usage-guide.md](docs/usage-guide.md).

## Documents

| Document                                                         | What is in it                                                 |
| ---------------------------------------------------------------- | ------------------------------------------------------------- |
| [docs/usage-guide.md](docs/usage-guide.md)                       | The full guide, step by step, with what works today           |
| [docs/cloud-sessions.md](docs/cloud-sessions.md)                 | The factory in Claude cloud sessions: set-up and what differs |
| [docs/telegram.md](docs/telegram.md)                             | Optional: decisions on your phone, and how to switch it off   |
| [docs/job-gates.md](docs/job-gates.md)                           | What a script checks before a review and before a merge       |
| [docs/capabilities.md](docs/capabilities.md)                     | What models are asked to do, with examples                    |
| [docs/agent-runtimes.md](docs/agent-runtimes.md)                 | Orchestrators other than Claude Code, compared                |
| [docs/ssh-worker.md](docs/ssh-worker.md)                         | Running jobs on a rented server over SSH                      |
| [docs/decision-policies.md](docs/decision-policies.md)           | What each project may decide without you, and batched cards   |
| [docs/previews.md](docs/previews.md)                             | Local previews of built apps, and where they could run next   |
| [docs/self-hosting-benchmark.md](docs/self-hosting-benchmark.md) | Optional: measuring open models on your own GPU               |
| [ROADMAP.md](ROADMAP.md)                                         | Vision, principles, stages and where help is wanted           |
| [LIMITATIONS.md](LIMITATIONS.md)                                 | What it cannot do yet                                         |
| [CONTRIBUTING.md](CONTRIBUTING.md)                               | How to pick an issue and open a pull request                  |
| [docs/PLAN.md](docs/PLAN.md) · [docs/adr/](docs/adr/)            | The v1 plan and the architecture decisions                    |

## Licence

MIT, see [LICENSE](LICENSE).
