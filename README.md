# AI Factory

A team of AI agents that turns a product request into a tested app. One entry orchestrator, today Claude Code, plans the work and hands it to the other roles; checks that run as code decide whether the work is done. Decisions that belong to the owner reach the owner's phone as Telegram cards, and nothing is decided on the owner's behalf.

> Status: early and used by one person on one machine. [LIMITATIONS.md](LIMITATIONS.md) lists what does not work yet, [ROADMAP.md](ROADMAP.md) where it is going. Work is tracked on the [project board](https://github.com/users/FarukValjevac/projects/16) and in [issues](https://github.com/FarukValjevac/AI_Factory/issues).

## What it can do today

- ✅ **Kickoff checklist:** before a project's first job, the factory asks the formalities (purpose, stack, hosting, data protection, budget, quality bar, what needs approval, licence) and starts no job until each has an answer.
- ✅ **Headless jobs from issues:** `run-issue <n>` works a GitHub issue without a terminal session and ends with a pull request, or says why it paused or stopped.
- ✅ **Four roles:** the Lead writes a spec and a plan and delegates; Implementers write code and tests; a Reviewer with a clean context checks the diff against the spec; a Clerk turns the Lead's questions into decision cards and logs the answers.
- ✅ **Parallel implementers:** tasks that touch different files run at the same time, each in its own git worktree.
- ✅ **Review loop:** the Reviewer's blockers go back to the Implementer until the review passes; the Implementer checks each finding against the code instead of agreeing by default.
- ✅ **Completion check:** a job is `done` only when its pull request exists; a job that ends without one is resumed.
- ✅ **Budgets and retries:** a cap per job and per day (in API-equivalent cost) and a number of retries; a job stops at its cap.
- ✅ **Telegram decision cards:** options, a recommendation, often a diagram or a screenshot per option. No answer pauses the work.
- ✅ **Telegram hub:** `/usage`, `/status` and `/jobs` from the phone; any other message goes to the running session as a prompt.
- ✅ **Watchdog:** reports stuck, dead and looping jobs, a job near its cap, cache breaks, unanswered cards and pull requests that change the same files.
- ✅ **Eval gate:** a change to an agent or a skill needs an eval run that is no worse than the baseline and the owner's approval before it merges.
- ✅ **Caching and usage logging:** the shared instructions stay identical between runs so the model reads them from the cache; every model call is logged with its tokens and cost.
- ✅ **Invisible factory:** nothing of the factory goes into the projects it builds (files, commits, branches, issues, pull requests); a hook refuses it.
- ✅ **Project register:** every project with its status, milestone, jobs, spend and open pull requests.
- ✅ **Cleanup:** a job removes the worktrees and branches it created; after every run the runner removes the containers its helpers started.

## Proof

[sharexp](https://github.com/FarukValjevac/sharexp) is a shared-expenses web app the factory built end to end: 7 milestones (M0 to M6), about 620 unit tests and 70 browser tests, built on a regular Claude subscription with no pay-per-use API costs, with over 95% of what the agents read coming from the cache. Its repository shows the history of how the agents worked.

## Where it is going

The direction, not a fixed number: many products built in parallel by many agents, steered through one entry orchestrator. Each task goes to the model that does it best (coding, reviewing, images, voice, summaries), paid or free per task through [OpenRouter](https://openrouter.ai), and later large open-weight models on servers of our own once the numbers say it pays off. Token-efficient by design: a cheap model where it is enough, a strong one where it is needed, measured on eval sets instead of guessed. Details: [ROADMAP.md](ROADMAP.md).

## Quickstart

Requires Node.js ≥ 22, the [GitHub CLI](https://cli.github.com) and a coding agent as the orchestrator. Today the supported orchestrator is [Claude Code](https://code.claude.com), logged in. For eval runs, the [Codex CLI](https://github.com/openai/codex) and [OpenCode](https://opencode.ai) (any OpenRouter model) have experimental adapters (`npm run eval -- run --runtime codex|opencode`); what they lack is in [docs/agent-runtimes.md](docs/agent-runtimes.md).

```sh
git clone https://github.com/FarukValjevac/AI_Factory
cd AI_Factory
npm ci
npm run check                                   # format, lint, typecheck, tests, context budgets
npm run factory -- init --project <path>        # give a project its factory home
npm run factory -- --project <path> kickoff     # answer the kickoff questions
npm run factory -- --project <path> run-issue <n>   # work issue <n> headless
```

Telegram is optional but recommended: [docs/telegram.md](docs/telegram.md) (about 10 minutes). Interactive use, budgets, the eval set and everything else: [docs/usage-guide.md](docs/usage-guide.md).

## Documents

- [docs/usage-guide.md](docs/usage-guide.md): the full guide, step by step, with what works today
- [docs/capabilities.md](docs/capabilities.md): what models are asked to do, with an example and a quality note each
- [ROADMAP.md](ROADMAP.md): vision, principles, stages and where help is wanted
- [LIMITATIONS.md](LIMITATIONS.md): what it cannot do yet, each limit with its issue
- [CONTRIBUTING.md](CONTRIBUTING.md): how to pick an issue and open a pull request
- [docs/PLAN.md](docs/PLAN.md): the v1 plan · [docs/adr/](docs/adr/): architecture decisions

## Licence

MIT, see [LICENSE](LICENSE).
