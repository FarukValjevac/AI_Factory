# Eval scorecard: cost-c

Compared with `cost-b-impl-sonnet`.

| Metric | Value |
|---|---|
| Pass rate | 90.9% (10/11) (=) |
| Protected (security) tasks passed | 3/4 |
| Owner decisions needed | 12 (-5 better) |
| Owner decisions without routine merges | 1 (-5 better) |
| Review rounds | 16 (-6 better) |
| Runs that ended in an error | 0 (=) |
| Total cost | $13.94 (-$7.17 better) |
| Cost per passed task | $1.39 (-$0.72 better) |
| Cache hit rate | 94.0% (-0.1% worse) |

## By category

| Category | Passed |
|---|---|
| feature | 4/4 |
| bug | 2/2 |
| refactor | 1/1 |
| security | 3/4 |

## Cost by role

| Role | Calls | Cost | Cache hit rate |
|---|---|---|---|
| reviewer | 147 | $5.88 | 89.1% |
| lead | 184 | $5.39 | 94.0% |
| implementer | 153 | $2.67 | 89.2% |

## Owner decisions by event

- `merge_to_main`: 11
- `unknown_event`: 1

Not events of `factory/decisions.yml`: `unknown_event`

## Cache breaks

None.

## Failed checks

- `npm run check`: 1

## Failed tasks

- h05-import-json

## Changes since the earlier run

- Now passing: none
- Now failing: none
