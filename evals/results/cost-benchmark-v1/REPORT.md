# Cost benchmark v1 (#34): model and effort per role

**Decision (owner):** keep setup A, every role on Opus: Lead high, Implementer medium, Reviewer high. The Clerk stays on Haiku/low. The task set is too small to change the defaults. Compare again on real, large work: the v1 acceptance run (#51) or the first real jobs, against these results.

## Setups and results

The same 11 tasks ran once per setup: the hard set h01–h08 and the security set s01–s03, all on the `invoice-kit` fixture. Costs are API-equivalent; on a Max plan they measure usage, and nothing is billed.

| Setup                                                   | Passed | Security | Cost   | Review rounds (hard) |
| ------------------------------------------------------- | ------ | -------- | ------ | -------------------- |
| A: all Opus (current)                                   | 10/11  | 3/3      | $16.59 | 13                   |
| B: Implementer on Sonnet                                | 10/11  | 3/3      | $21.10 | 19                   |
| C: Implementer on Sonnet, Lead and Reviewer on `medium` | 10/11  | 3/3      | $13.94 | 13                   |

- A's numbers combine `a-all-opus-hard/` (hard set) with `s01`–`s03` from `../baseline-v1/`.
- h05-import-json fails in every setup, so its failure says more about the task than about the setup.
- D (all Opus, Lead and Reviewer on `medium`) was started, then stopped by the owner, and has no results.

## Findings

- **B costs more, not less.** The Sonnet Implementer itself is cheaper, but its code needed more review rounds (19 vs 13). Every round runs the Opus Reviewer again, and the Reviewer's extra cost outweighs the saving. Judge cost per finished task, not per call.
- **C is 16 % cheaper at equal quality on this set.** The saving most likely comes from the lower effort of Lead and Reviewer (D would have shown this).

## Why not adopt C

The set is not representative of real work:
- `invoice-kit` is about 160 lines in 5 files, so every task fits in context. Real apps have 10k–100k lines, and finding the right code is the main work.
- The set has no vague or changing requirements, no UI, database, migrations or external APIs, and no long jobs with parallel implementers.
- There was one run per task, so a single task can flip by chance.

Lower effort is most likely to hurt exactly where the set does not look: large codebases and unclear specs.

## Recommendation per role, for the comparison on real work

| Role        | Now         | Candidate        | Watch                                                     |
| ----------- | ----------- | ---------------- | --------------------------------------------------------- |
| Lead        | Opus high   | Opus medium      | spec quality, decision cards per job, plan rework         |
| Reviewer    | Opus high   | Opus medium      | missed defects found later, security findings             |
| Implementer | Opus medium | keep (not Sonnet) | review rounds; Sonnet raised them by half                |
| Clerk       | Haiku low   | keep             | none                                                      |

To try a candidate on real work without changing the factory, run it on one arm only: `npm run eval -- run <tasks> --roles lead=:medium,reviewer=:medium`. On a job, change the role's front matter on a branch; the agent and skill gate then asks for the comparison and the owner's approval.
