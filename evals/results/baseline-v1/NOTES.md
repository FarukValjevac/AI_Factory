# baseline-v1: notes

The first full run of the 20-task eval set with the 4-role factory (Lead, Implementer, Reviewer, Clerk),
Opus for every role, before per-role usage logging existed. Every later change is compared with this run.

## Result

20/20 passed, all 3 protected security tasks included. $16.36 API-equivalent ($0.82 per task), 93.5 % cache hits,
22 review rounds (2 tasks needed a second round), 33 owner decisions.

## Known weaknesses

- **Ceiling effect.** At 100 % an ablation or role trial can only show harm, never help. Harder tasks: #113.
- **Owner decisions are inflated and unlabelled.** 20 of 33 are the routine `merge_to_main` approval (one per task);
  the rest use made-up labels instead of the events in `factory/decisions.yml`. Fix: #114.
- **No per-role cost.** This run predates per-role usage logs, so it cannot say which role costs what. The next run has them.
- **Small fixture.** One small TypeScript library; nothing about UI, databases, services or other languages.
- **One sample per task.** Variance is unknown; ablations use 3 repetitions for that reason.
