# 0011: New agent instructions: design, short notes, own technical decisions?

- Event: `agent_or_skill_change`
- Outcome: Chose **A) Approve** (the recommendation)
- Decided by: owner, on Telegram
- At: 2026-12-23

## Context

1. Design rules, fewer notes: 10 of 10 test tasks passed, $5.76 instead of $8.06. Reviews cost half and find the same; better code is not proven. 2) The factory answers technical questions itself, day and night, and tells you. You are still asked about money, accounts, keys and security. Part 2 is merged only if its own test, running now, passes.

## Options

- A) Approve: Both go live with the next release (recommended)
- B) Reject: The agents keep their current instructions

## Links

- [PR #486 (part 1)](https://github.com/FarukValjevac/AI_Factory/pull/486)
- [Issue #475 (part 2)](https://github.com/FarukValjevac/AI_Factory/issues/475)
