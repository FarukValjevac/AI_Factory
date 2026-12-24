# Cloud sessions

The factory in a Claude cloud session, for example started from a phone. What differs from a computer:

| On a computer                                                                 | In a cloud session                                                                                                               |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `gh pr …`, `gh issue …`, `gh repo view` work                                  | Refused with a 403: they use GitHub's GraphQL interface. `gh api repos/…` (REST) and `gh run list` work                          |
| `gh pr merge` or `factory merge`                                              | `factory merge`, which uses REST in both places                                                                                  |
| Headless jobs: `run-issue`, `coach`, `garden`                                 | Refused at once: `claude -p` is not signed in there. Use `/factory:run` or `/factory:start` in the session                       |
| `audit` checks the code and lets a model review it                            | Only the checks: `audit --no-review`. The review starts `claude -p` too                                                          |
| Decision cards are answered on Telegram                                       | Telegram alerts with a link, the answer is given in the session ([telegram.md](telegram.md#5-cloud-sessions-alerts-with-a-link)) |
| Hooks come from the plugin and from this repository's `.claude/settings.json` | Only the plugin's hooks run in a project thread                                                                                  |

The factory's code calls GitHub through `gh api` wherever a cloud session needs it (`src/github/rest.ts`), so there is one
way for both. The remaining `gh pr` calls belong to parts that run only on a computer: headless jobs and the Telegram hub.

**Merges keep their guard.** A merge with `gh api -X PUT …/pulls/<n>/merge` is blocked until every check on the pull
request's last commit is finished, none has failed and at least one has passed. When the same pull request workflow
ran a check again on that commit, only the later result counts, unless it was skipped. A pull request that GitHub reports
as blocked or behind its base stays blocked too. The pull request must be written out, without variables or `$(…)` that the guard cannot read.

## What has been tried

Tried in a cloud session on 2026-12-24:

- `gh pr list` and `gh repo view` end with a 403; reading issues and pull requests with `gh api` and `gh run list` work.
- `claude -p` ends with "Authentication error".

- Whole jobs with `/factory:run`, started by a message in the Claude app: the Lead read the issue, wrote the plan, had the
  change reviewed, ran the gate and merged with `factory merge` once the checks were green. In the job for
  [#561](https://github.com/FarukValjevac/AI_Factory/issues/561) every role was the plugin's own: the implementer built the
  change and two revisions, the reviewer read it three times. Nothing used the owner's computer.
- The plugin's guards run: a commit that looked like one on `main` was blocked.

Not tried yet: a job that needs an answer on Telegram, and a session that ends in the middle of a job.
