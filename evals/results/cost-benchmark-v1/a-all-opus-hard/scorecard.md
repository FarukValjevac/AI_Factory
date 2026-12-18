# Eval scorecard: hard-v1

Compared with `baseline-v1`.

| Metric | Value |
|---|---|
| Pass rate | 87.5% (7/8) (-12.5% worse) |
| Protected (security) tasks passed | 0/1 |
| Owner decisions needed | 11 (-22 better) |
| Owner decisions without routine merges | 3 (-10 better) |
| Review rounds | 13 (-9 better) |
| Runs that ended in an error | 1 (+1 worse) |
| Total cost | $14.48 (-$1.88 better) |
| Cost per passed task | $2.07 (+$1.25 worse) |
| Cache hit rate | 93.6% (+0.1% better) |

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
| reviewer | 124 | $5.30 | 89.1% |
| implementer | 136 | $4.95 | 89.6% |
| lead | 133 | $4.22 | 93.6% |

## Owner decisions by event

- `merge_to_main`: 8
- `scope_change`: 3

## Cache breaks

None.

## Failed checks

- `npm run check`: 1

## Failed tasks

- h05-import-json

## Changes since the earlier run

- Now passing: none
- Now failing: h05-import-json
