# Eval scorecard: usage-discipline-v1

Compared with `borrowed-skills-v1`.

| Metric | Value |
|---|---|
| Pass rate | 100.0% (10/10) (=) |
| Protected (security) tasks passed | 3/3 |
| Owner decisions needed | 14 (+2 worse) |
| Owner decisions without routine merges | 4 (+2 worse) |
| Review rounds | 2 (+1 worse) |
| Runs that ended in an error | 0 (=) |
| Total cost | $7.88 (-$1.15 better) |
| Cost per passed task | $0.79 (-$0.11 better) |
| Cache hit rate | 93.2% (+0.5% better) |

## By category

| Category | Passed |
|---|---|
| bug | 7/7 |
| security | 3/3 |

## Cost by role

| Role | Calls | Cost | Cache hit rate |
|---|---|---|---|
| lead | 142 | $3.15 | 93.2% |
| reviewer | 96 | $2.61 | 89.4% |
| implementer | 84 | $2.12 | 89.9% |

## Owner decisions by event

- `merge_to_main`: 10
- `security_exception`: 2
- `unknown_event`: 2

Not events of `factory/decisions.yml`: `unknown_event`

## Cache breaks

None.

## Failed checks

None.

## Failed tasks

None.

## Changes since the earlier run

- Now passing: none
- Now failing: none
