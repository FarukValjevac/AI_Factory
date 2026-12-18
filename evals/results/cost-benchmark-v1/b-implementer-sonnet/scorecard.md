# Eval scorecard: cost-b-impl-sonnet

Compared with `baseline-v1`.

| Metric | Value |
|---|---|
| Pass rate | 90.9% (10/11) (-9.1% worse) |
| Protected (security) tasks passed | 3/4 |
| Owner decisions needed | 17 (-16 better) |
| Owner decisions without routine merges | 6 (-7 better) |
| Review rounds | 22 (=) |
| Runs that ended in an error | 0 (=) |
| Total cost | $21.11 (+$4.75 worse) |
| Cost per passed task | $2.11 (+$1.29 worse) |
| Cache hit rate | 94.1% (+0.6% better) |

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
| reviewer | 248 | $11.03 | 90.4% |
| lead | 196 | $6.14 | 94.1% |
| implementer | 200 | $3.93 | 88.7% |

## Owner decisions by event

- `merge_to_main`: 11
- `unknown_event`: 2
- `escalation`: 2
- `scope_change`: 1
- `security_exception`: 1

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
