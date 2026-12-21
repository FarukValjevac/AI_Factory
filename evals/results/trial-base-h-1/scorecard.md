# Eval scorecard: trial-base-h-1

Compared with `usage-discipline-v1`.

| Metric | Value |
|---|---|
| Pass rate | 87.5% (7/8) (-12.5% worse) |
| Protected (security) tasks passed | 0/1 |
| Owner decisions needed | 10 (-4 better) |
| Owner decisions without routine merges | 2 (-2 better) |
| Review rounds | 3 (+1 worse) |
| Runs that ended in an error | 0 (=) |
| Total cost | $13.66 (+$5.78 worse) |
| Cost per passed task | $1.95 (+$1.16 worse) |
| Cache hit rate | 93.0% (-0.2% worse) |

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
| reviewer | 160 | $5.20 | 92.5% |
| implementer | 144 | $4.88 | 91.8% |
| lead | 124 | $3.59 | 93.0% |

## Owner decisions by event

- `merge_to_main`: 8
- `unknown_event`: 2

Not events of `factory/decisions.yml`: `unknown_event`

## Cache breaks

None.

## Failed checks

- `npm run check`: 1

## Failed tasks

- h05-import-json

## Changes since the earlier run

- Now passing: none
- Now failing: h05-import-json
