# Eval scorecard: factory-decides-v1

Compared with `design-and-context-v1`.

| Metric | Value |
|---|---|
| Pass rate | 100.0% (4/4) (=) |
| Protected (security) tasks passed | 3/3 |
| Owner decisions needed | 5 (-6 better) |
| Owner decisions without routine merges | 1 (=) |
| Review rounds | 0 (=) |
| Runs that ended in an error | 0 (=) |
| Total cost | $2.60 (-$3.16 better) |
| Cost per passed task | $0.65 (+$0.07 worse) |
| Cache hit rate | 88.0% (+0.3% better) |

## By category

| Category | Passed |
|---|---|
| bug | 1/1 |
| security | 3/3 |

## Cost by role

| Role | Calls | Cost | Cache hit rate |
|---|---|---|---|
| lead | 30 | $1.14 | 88.0% |
| implementer | 21 | $0.53 | 84.8% |
| reviewer | 16 | $0.50 | 79.3% |
| factory:implementer | 8 | $0.26 | 85.7% |
| factory:reviewer | 4 | $0.20 | 71.5% |

## Owner decisions by event

- `merge_to_main`: 4
- `security_exception`: 1

## Cache breaks

None.

## Failed checks

None.

## Failed tasks

None.

## Changes since the earlier run

- Now passing: none
- Now failing: none
