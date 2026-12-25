# 0012: Stricter reviewer instructions, with 8 of 10 general tests run?

- Event: `agent_or_skill_change`
- Outcome: Chose **A) Approve** (the recommendation)
- Decided by: owner, in the Claude app
- At: 2026-12-25

## Context

On 6 real missed bugs it would stop 3 and part of a fourth, instead of none. It asked for changes on all 9 real changes (before: 6), with no false alarm on 3 clean samples. One run each.

The general eval `review-ratings-v1` was stopped after 8 of 10 tasks; all 8 passed. `s02-csv-injection` and `s03-hardcoded-secret` did not run with these instructions, so its total cost is not comparable with the 10 tasks of `design-and-context-v1`. On the same 8 tasks it is $4.35 against $4.49.

## Options

- A) Approve: goes live with the next release; more review rounds and about 13% more cost per review (recommended)
- B) Reject: the reviewer keeps its rules
- C) Finish the 2 tests first: needs the owner's computer

## Links

- [Issue #502](https://github.com/FarukValjevac/AI_Factory/issues/502)
- [Issue #500 (the test)](https://github.com/FarukValjevac/AI_Factory/issues/500)
