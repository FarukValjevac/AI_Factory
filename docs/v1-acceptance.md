# v1 acceptance report

Is v1 of the factory proven on real work? Written 2026-12-20 from the showcase app's job ledger and decision log and from the eval runs in `evals/results/`. As the owner decided, the proof is a real app built end to end, not only the small eval set; the eval runs add the comparison under fixed conditions.

## Verdict

v1 is proven for one real web app on one stack. Every milestone was built by headless jobs without code edits by the owner, every owner decision was logged, and the cost per task is known and stable. The limits of this proof are in [LIMITATIONS.md](../LIMITATIONS.md).

## 1. A real app, built end to end

[sharexp](https://github.com/FarukValjevac/sharexp), a shared-expenses web app (Next.js, Postgres, Playwright), was built in 7 milestones (M0 to M6) by `run-issue` jobs: accounts and groups, expenses with four split modes, multi-currency, balances and settling up, account deletion (GDPR), English and German, and a visual redesign. About 620 unit tests and 70 browser tests.

|                                                             |                                                                               |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Job runs                                                    | 11: 10 ended `done`, 1 `paused` (waiting for an owner decision, then resumed) |
| Code edits by the owner                                     | 0                                                                             |
| Cost per milestone (API-equivalent, used on a subscription) | $18 to $26                                                                    |
| Share of input read from the cache                          | 96.2 %                                                                        |

Each milestone was checked again on a fresh clone before it reached main (unit and browser tests, the acceptance criteria). From now on this runs without a session: the final acceptance (#254) with hidden scenarios (#270).

## 2. Every decision reached the owner and is logged

13 decisions are logged for the app: product rules (who may leave a group, who gets leftover cents, what happens when a group's creator deletes the account), a design direction chosen from screenshots, two merges, and three permission requests (two denied, one discussed). Every one reached the owner on Telegram; two of them were also recorded from the session, as duplicates. 8 of the 12 answers followed the recommendation; the two merge cards had none, and for the design the owner chose another direction than the one recommended. The factory's own changes to agents, skills and hooks went through the same cards ([docs/decisions/](decisions/)).

## 3. Cost per task is known and stable

The same 10 tasks (7 bugs, 3 security, sample codebase), with all roles, after each change to how the agents work:

| Run                  | Passed | Cost per passed task | Cache hit rate |
| -------------------- | ------ | -------------------- | -------------- |
| invisible-factory-v1 | 10/10  | $0.84                | 92.7 %         |
| borrowed-skills-v1   | 10/10  | $0.90                | 92.7 %         |
| usage-discipline-v1  | 10/10  | $0.79                | 93.2 %         |
| hidden-acceptance-v1 | 10/10  | $0.81                | 93.0 %         |

The full 20-task baseline (`baseline-v1`) passed 20/20 at $0.82 per task. Pass rate held at 100 % and the cost stayed between $0.79 and $0.90 per task.

## 4. Failures and what fixed them

Classified with [factory/templates/failure-triage.md](../factory/templates/failure-triage.md); the full list is [factory/lessons.md](../factory/lessons.md).

| Failure                                                                    | Class          | Fix                                                                         |
| -------------------------------------------------------------------------- | -------------- | --------------------------------------------------------------------------- |
| A job ended "done" while helpers still ran in the background               | judgment       | Completion check in code: done only with the final pull request (lesson 43) |
| Helpers left containers and volumes behind                                 | skill          | Cleanup of what the run started (lesson 45)                                 |
| A job left the main checkout on its branch                                 | judgment       | Warning after every run (lesson 46)                                         |
| A permission card called removing the agent's own temp folder irreversible | knowledge      | `temp_cleanup` event, never asked (lesson 40)                               |
| Collision alerts on a job's own task branches                              | knowledge      | Watchdog filter (lesson 44)                                                 |
| One long steering session re-read its whole context on every wake-up       | overload       | Fresh session per milestone, wake on events (lesson 41)                     |
| Closed issues showed no ticked criteria                                    | knowledge      | Jobs report and tick criteria (#208)                                        |
| An eval task never started and counted as failed                           | infrastructure | Retry, then not scored (#207)                                               |
| A hidden scenario checked only the end state and missed a bug              | judgment       | Scenarios state the whole intent, proven on a planted bug (lesson 50)       |

## What this does not prove yet

One app, one stack, one machine, no deployment, and a small eval set: see [LIMITATIONS.md](../LIMITATIONS.md) and the [roadmap](../ROADMAP.md).
