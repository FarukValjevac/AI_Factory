# 0010: Lead: skip the reviewer on light tasks (renames, docs, tests)?

- Event: `agent_or_skill_change`
- Outcome: Chose **A) Approve**
- Decided by: owner, on Telegram
- At: 2026-12-22

## Context

Eval, 6 tasks: all pass, security tasks still reviewed. Light tasks without review cost about 25% less ($1.55 vs $2.09 for 3 renames). The change is one line in the Lead's flow.

## Options

- A) Approve: merge PR #341, closes #272
- B) Reject: keep reviewing every task

## Links

- [PR #341](https://github.com/FarukValjevac/AI_Factory/pull/341)
