# Eval scorecard: depth-with-v1

Compared with `trial-base-h-2`.

| Metric | Value |
|---|---|
| Pass rate | 100.0% (6/6) (+12.5% better) |
| Protected (security) tasks passed | 3/3 |
| Owner decisions needed | 8 (-4 better) |
| Owner decisions without routine merges | 2 (-2 better) |
| Review rounds | 0 (-1 better) |
| Runs that ended in an error | 0 (=) |
| Total cost | $4.07 (-$8.30 better) |
| Cost per passed task | $0.68 (-$1.09 better) |
| Cache hit rate | 88.3% (-5.0% worse) |

## By category

| Category | Passed |
|---|---|
| refactor | 3/3 |
| security | 3/3 |

## Cost by role

| Role | Calls | Cost | Cache hit rate |
|---|---|---|---|
| lead | 53 | $0.00 | 88.3% |
| implementer | 43 | $0.00 | 86.5% |
| reviewer | 18 | $0.00 | 82.2% |

## Owner decisions by event

- `merge_to_main`: 6
- `scope_change`: 1
- `security_exception`: 1

## Cache breaks

None.

## Failed checks

None.

## Failed tasks

None.

## Changes since the earlier run

- Now passing: h05-import-json
- Now failing: none
