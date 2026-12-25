# Cloud sessions

The factory in a Claude cloud session, for example started from a phone. What differs from a computer:

| On a computer                                                                 | In a cloud session                                                                                                                      |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `gh pr …`, `gh issue …`, `gh repo view` work                                  | Refused with a 403: they use GitHub's GraphQL interface. `gh api repos/…` (REST) and `gh run list` work                                 |
| `gh pr merge` or `factory merge`                                              | `factory merge`, which uses REST in both places                                                                                         |
| Headless jobs: `run-issue`, `coach`, `garden`                                 | Refused at once: `claude -p` is not signed in there. Use `/factory:run` or `/factory:start` in the session                              |
| `audit` checks the code and lets a model review it                            | Only the checks: `audit --no-review`. The review starts `claude -p` too                                                                 |
| Decision cards are answered on Telegram                                       | Asked in the session; with Telegram on, an alert with a link comes too ([telegram.md](telegram.md#5-cloud-sessions-alerts-with-a-link)) |
| `factory cost` shows what a job's helpers took                                | Says that the numbers are not available: a project thread keeps no conversation to read them from                                       |
| Hooks come from the plugin and from this repository's `.claude/settings.json` | Only the plugin's hooks run in a project thread                                                                                         |

The factory's code calls GitHub through `gh api` wherever a cloud session needs it (`src/github/rest.ts`), so there is one
way for both. The remaining `gh pr` calls belong to parts that run only on a computer: headless jobs and the Telegram hub.

**Merges keep their guard.** A merge with `gh api -X PUT …/pulls/<n>/merge` is blocked until every check on the pull
request's last commit is finished, none has failed and at least one has passed. When the same pull request workflow
ran a check again on that commit, only the later result counts, unless it was skipped. A pull request that GitHub reports
as blocked or behind its base stays blocked too. The pull request must be written out, without variables or `$(…)` that the guard cannot read.

## Set up once, for every project

In the cloud environment that your projects share:

| Variable                      | What it does                                                                                                                                                                              |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FACTORY_HOMES`, `FACTORY_DB` | Put settings, notes and the database in the project's storage (`/mnt/project-files/…`). Elsewhere they are lost: `/factory:start` stops when the settings and notes would be, and says so |
| `FACTORY_OWNER_DEFAULTS`      | Your kickoff answers for all projects ([decision-policies.md](decision-policies.md#the-same-choice-for-every-project))                                                                    |
| `FACTORY_ATTRIBUTION=off`     | No credits to Claude on GitHub: the rule goes to the Lead and its helpers, and a hook refuses commits, pull requests and comments that carry them                                         |
| `FACTORY_TELEGRAM=off`        | Questions only in the session                                                                                                                                                             |

Rules for work without the factory go into the environment's setup script, which writes `~/.claude/CLAUDE.md`.

The factory starts only when you ask for it. If you want it to take some kinds of work by itself, say so in the same
file, for example: "Use the factory without being asked when a change touches sign-in, secrets, payments or personal
data. Do everything else without it, with tests, a separate review and green checks. A project's own
instructions win."

A new project then needs no pasted instructions. Say what you want "with the factory": the first job settles what is
open (your defaults, then what the repository shows, then one round of questions) and goes on with the request.

What stays manual:

- Choosing the repository and this environment when you create the project.
- A session that is already running keeps its old variables, rules and plugin; start a new one.
- A computer does not read the cloud environment: set the variables in its shell profile.
- A line that the cloud adds to a GitHub text after it was sent passes no hook. Read the text again, or let a workflow
  in the repository remove it.

## What has been tried

Tried in a cloud session on 2026-12-24:

- `gh pr list` and `gh repo view` end with a 403; reading issues and pull requests with `gh api` and `gh run list` work.
- `claude -p` ends with "Authentication error".

- Whole jobs with `/factory:run`, started by a message in the Claude app: the Lead read the issue, wrote the plan, had the
  change reviewed, ran the gate and merged with `factory merge` once the checks were green. In the job for
  [#561](https://github.com/FarukValjevac/AI_Factory/issues/561) every role was the plugin's own: the implementer built the
  change and two revisions, the reviewer read it three times. Nothing used the owner's computer.
- The plugin's guards run: a commit that looked like one on `main` was blocked.

- A helper cannot start helpers in a thread of a Claude project (`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1`, tried on
  2026-12-25). `/factory:run` therefore works on one issue per thread there and asks for a new thread for the next.

Not tried yet: that hand-over to a new thread, a `factory:lead` helper per issue on a computer, a job that needs an answer on Telegram, and a session that ends in the middle of a job.
