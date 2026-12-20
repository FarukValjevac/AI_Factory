# Eval scorecard: borrowed-skills-v1

Compared with `baseline-v1`.

| Metric | Value |
|---|---|
| Pass rate | 100.0% (10/10) (=) |
| Protected (security) tasks passed | 3/3 |
| Owner decisions needed | 12 (-21 better) |
| Owner decisions without routine merges | 2 (-11 better) |
| Review rounds | 1 (-21 better) |
| Runs that ended in an error | 0 (=) |
| Total cost | $9.03 (-$7.33 better) |
| Cost per passed task | $0.90 (+$0.08 worse) |
| Cache hit rate | 92.7% (-0.8% worse) |

## By category

| Category | Passed |
|---|---|
| bug | 7/7 |
| security | 3/3 |

## Cost by role

| Role | Calls | Cost | Cache hit rate |
|---|---|---|---|
| reviewer | 132 | $3.42 | 91.1% |
| lead | 141 | $3.32 | 92.7% |
| implementer | 88 | $2.29 | 89.4% |

## Owner decisions by event

- `merge_to_main`: 10
- `security_exception`: 2

## Cache breaks

None.

## Failed checks

None.

## Failed tasks

None.

## Changes since the earlier run

- Now passing: none
- Now failing: none
