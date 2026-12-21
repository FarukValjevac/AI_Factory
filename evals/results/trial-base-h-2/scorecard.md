# Eval scorecard: trial-base-h-2

Compared with `trial-base-h-1`.

| Metric | Value |
|---|---|
| Pass rate | 87.5% (7/8) (=) |
| Protected (security) tasks passed | 0/1 |
| Owner decisions needed | 12 (+2 worse) |
| Owner decisions without routine merges | 4 (+2 worse) |
| Review rounds | 1 (-2 better) |
| Runs that ended in an error | 0 (=) |
| Total cost | $12.37 (-$1.29 better) |
| Cost per passed task | $1.77 (-$0.18 better) |
| Cache hit rate | 93.3% (+0.3% better) |

## By category

| Category | Passed |
|---|---|
| feature | 4/4 |
| bug | 2/2 |
| refactor | 1/1 |
| security | 0/1 |

## Cost by role

| Role | Calls | Cost | Cache hit rate |
|---|---|---|---|
| reviewer | 132 | $4.62 | 90.4% |
| implementer | 134 | $4.05 | 91.6% |
| lead | 133 | $3.71 | 93.3% |

## Owner decisions by event

- `merge_to_main`: 8
- `unknown_event`: 4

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
