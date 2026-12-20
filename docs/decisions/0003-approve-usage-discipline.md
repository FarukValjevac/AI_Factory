# 0003: Approve the usage-discipline rules for the roles?

- Event: `agent_or_skill_change`
- Outcome: Chose **A) Approve** (the recommendation)
- Decided by: owner, via telegram
- At: 2026-12-20T13:55:11.045Z

## Context

Agents use tools only when needed: parallel helpers only on different files, stop helpers/servers/containers when a task ends, Lead never ends its turn while a helper runs (#198), commands before whole-file reads. Eval: 10/10, security 3/3, $0.79 per task (was $0.90).

## Options

- A) Approve: merge PR #206 (plugin 0.8.0) (recommended)
- B) Reject: keep the roles as they are

## Links

- [PR #206](https://github.com/FarukValjevac/AI_Factory/pull/206)
