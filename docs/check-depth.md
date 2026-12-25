# Check depth per task

Not every task needs every check. The Lead gives each task in `plan.md` a check depth from its risk, and the task gets only the checks its depth asks for. Full sweeps (every hidden scenario, a security pass over the whole code) belong in a slower batch pass, not on every task, to save tokens.

| Depth  | Checks                                                    | Skips                                     |
| ------ | --------------------------------------------------------- | ----------------------------------------- |
| light  | tests and lint (the project's checks, CI)                 | review, security review, hidden scenarios |
| normal | tests and lint, plus an independent review                | security review, hidden scenarios         |
| deep   | tests and lint, review, security review, hidden scenarios | nothing                                   |

The reviewer's model follows the depth: Opus for deep, Sonnet for normal, Haiku for light when you want every change reviewed (`REVIEW_MODEL` in [src/jobs/depth.ts](../src/jobs/depth.ts)). Measured once on 12 small changes, 8 with a planted bug: all three found all 8; Opus raised no false alarm on the 4 correct ones, Sonnet and Haiku one each. The changes were small and the bugs plain, so this says little about large changes.

## Choosing the depth

- **light:** no behaviour a user can see changes, or a test would catch any mistake: docs and copy, comments, renames, formatting, test-only changes, config without behaviour.
- **normal:** the default for a feature or a bug fix in ordinary code.
- **deep:** anything where a mistake is expensive or hard to see: authentication and permissions, money, secrets and personal data, deleting or migrating data, input from outside (forms, uploads, webhooks, URLs), shell commands, dependencies, public APIs, infrastructure.
- In doubt, the deeper one. A task whose depth is missing or not one of the three counts as **deep**.

## How many reviews

At most two full ones per task. What is left after the second is fixed with a test each and confirmed by the Lead; a third review only when a blocker was still open or the design changed ([job-gates.md](job-gates.md)). The reviewer never waits for CI.

## Where it is recorded

The `Depth` column of the task table in `plan.md` (template: [factory/templates/plan.md](../factory/templates/plan.md)). `npm run factory -- depth <job>` prints, per task of the job's plan, its depth and the checks to run and to skip (`--json` for scripts); the rules are in [src/jobs/depth.ts](../src/jobs/depth.ts).

The final acceptance of a job (tests on a fresh copy, hidden scenarios its change touches, acceptance criteria) still runs for every job: it costs no model tokens and is the last gate before a merge.

Every job's prompt carries these rules in short form (`EFFORT_RULES` in [src/jobs/depth.ts](../src/jobs/depth.ts)): keep the two in step.

The Lead fills in the depth when it plans and starts no reviewer for a light task. Measured on the eval set: rename tasks about 25% cheaper, no escaped defects ([#272](https://github.com/FarukValjevac/AI_Factory/issues/272)).
