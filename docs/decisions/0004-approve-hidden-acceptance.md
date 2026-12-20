# 0004: Approve the hidden acceptance tests and their guard?

- Event: `agent_or_skill_change`
- Outcome: Chose **A) Approve** (the recommendation)
- Decided by: owner, via telegram
- At: 2026-12-20T17:18:23.254Z

## Context

New guard: building agents can't read, search or edit the hidden test scenarios. After a job, only scenarios the change touches run on a fresh copy; verdict only. sharexp: a branch with a wrong transfer fails, main passes. Eval: 10/10, security 3/3, $0.81/task (was $0.79), nothing blocked by mistake.

## Options

- A) Approve: merge PR #285 (plugin 0.9.0) (recommended)
- B) Reject: no hidden tests for now

## Links

- [PR #285](https://github.com/FarukValjevac/AI_Factory/pull/285)
