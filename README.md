# AI Factory

**A team of AI agents that turns a request into a tested, reviewed pull request.**

> **This is a proof of concept, and it works.** It built [one web app](https://github.com/FarukValjevac/sharexp) from an empty repository, without me editing its code, and it works on [one existing project](https://github.com/FarukValjevac/TerLLM) and on itself. I am its only user so far, as far as I know. [LIMITATIONS.md](LIMITATIONS.md) says what is missing or unproven.

## The problem

A coding agent can write a feature in minutes. Then it says "done", and you have to find out whether that is true. Maybe the tests never ran. Maybe it weakened a test to get it green. Asking the same agent to check its work helps little, because it starts from the same assumptions that led to the mistake.

I didn't try to build a smarter agent. I use the ones that exist, today [Claude Code](https://code.claude.com), and organise the work so that "done" has to be proven.

## How it works

```
your request
     │
     ▼
   Lead ────────▶ writes down what "done" means and splits the work into small tasks
     │
     ▼
Implementer ◀──────────────┐    writes the code and its tests
     │                     │
     ▼                     │
  Script: checks pass? ─no─┤    runs format, lint, types and tests
     │ yes                 │
     ▼                     │
 Reviewer: any problems? ─┘ yes  sees the spec and the change, not the author's reasoning
     │ no
     ▼
  Script: may it merge? ───▶    CI green, this exact change approved, your yes where you want one
```

Say you ask for a CSV export of your invoices:

1. **The Lead** writes down what can be checked: the file opens with one row per invoice, amounts have two decimals, an empty list gives only the header. It plans the task and writes no product code.
2. **An Implementer** builds it on its own branch, with a test for each of those points.
3. **A script** runs the project's checks. If one is red, the work goes straight back and no review is spent on it.
4. **A Reviewer** that starts with an empty conversation compares the change with the list. It might notice that a customer name starting with `=` runs as a formula in Excel. The Implementer fixes that and adds a test.
5. **A second script** merges only if nothing is missing. If you want to approve merges yourself, it waits for you.

## Why it works

**The one who checks did not write the code.** The Reviewer gets the spec and the change, and nothing about how the author reasoned. It can't be talked into a mistake by a good explanation, so it has to judge what the code does.

**Scripts decide what can be decided by a script.** An agent can claim that the tests pass. The script runs them. It also lists changed or deleted tests and changes to the usual check settings, so that a weakened check stands out. If the code changes after the review, the approval no longer counts.

**"Done" is written down before the work starts.** The Implementer builds towards the same list the Reviewer checks against. Without it, a review is only an opinion.

**Each agent sees only what it needs.** An agent rereads its whole conversation at every step, so long conversations are slow and expensive. Here the tasks are small and agents hand work over in short files. The instructions they share never change during a job, so the model can read them from its cache at a fraction of the price.

**Dangerous steps are blocked.** Hooks, small programs that run before an agent's command, refuse commits on the main branch, force pushes and reading secret files. This doesn't depend on the agent remembering a rule.

**You decide only what is yours to decide.** Deployments, deleting data and security exceptions always come to you, with options and a recommendation, and the work waits for your answer. You choose what else you want to be asked. Technical questions the factory answers itself and logs.

None of these ideas is new. Software teams have worked with specs, code review and CI for a long time. Agents need them even more, because they work fast and sound sure when they are wrong.

## Does it really work?

What I measured, and what each number does not show:

| Result                                                                                                                                                                                                | What it does not show                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [sharexp](https://github.com/FarukValjevac/sharexp), a shared-expenses app, built in 7 milestones with about 620 unit and 70 browser tests. I edited no code; 13 decisions were logged for me to make | One app on one stack, built with an early version                                                                        |
| 96% of what the agents read there came from the cache. It ran on a normal Claude subscription, with no pay-per-use costs                                                                              | The same work at API prices would have cost $18 to $26 per milestone                                                     |
| 20 of 20 small practice tasks solved, and 88% on a harder set                                                                                                                                         | The tasks are small and use one sample codebase                                                                          |
| In ten reviewed tasks, the first two reviews found 42 of 43 serious problems                                                                                                                          | Only the problems that were found at all can be counted                                                                  |
| Tested on 6 real bugs that earlier reviews had missed, the improved Reviewer caught 3 and part of a fourth                                                                                            | It still misses bugs. Its new rules were written after seeing these six, so expect less on new ones. Each was tried once |

I have not yet shown that it beats a single good agent on the same work. I am collecting numbers from real issues done both ways, though not the same issues. Details: [acceptance report](docs/v1-acceptance.md), [eval results](evals/results/), [LIMITATIONS.md](LIMITATIONS.md).

## What I learned: every extra check has to earn its cost

I built the factory by adding: another role, another review round, one more rule, because more checking felt safer. Then I measured ten of its tasks:

- **The first two reviews do the work.** The 14 later ones together found one serious problem.
- **Long conversations are the hidden cost.** In the one job I could cost in full, 28% went into writing code, reviews and plans. The rest went into storing and rereading conversations.
- **Roles nobody calls are not free.** Two roles were practically never used, but still had to be described, tested and kept up to date.

So I am making it slimmer. A task now gets at most two full reviews, with a third only if a blocker is still open or the design changed. Otherwise the Lead confirms the last fixes, each with its own test. Simple tasks such as docs and renames skip the review. In my own projects I am trying out using the factory only for risky work, such as sign-in, personal data, payments and releases. Smaller changes get tests, one independent review and green checks without it.

If quality drops, the third review comes back. My advice to anyone building an agent team: measure what each part catches, and keep the parts that earn their cost.

## Install

If you try it, [tell me what broke](https://github.com/FarukValjevac/AI_Factory/issues/493). That helps me most right now.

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
| [docs/features.md](docs/features.md)                             | Everything it can do, feature by feature                      |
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
