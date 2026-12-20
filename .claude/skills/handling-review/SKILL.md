---
name: handling-review
description: Act on code review findings with verification, not blind agreement. Use when you receive a review (a review file, pull request comments or a reviewer's verdict) before changing any code for it.
---

# Handling a review

A review is a set of claims about the code. Check each one before acting on it.

## For each finding

1. **Read all findings first.** Some depend on each other. Unclear what one asks? Do not guess: leave it unchanged and name it in your reply.
2. **Verify it against the code.** Open the `path:line`, read the surrounding code, run the test or command that would show the problem. Is it true for this code, this stack and this spec?
3. **Decide:**
   - **Correct:** fix it.
   - **Wrong:** do not change the code. Push back with evidence: the test, the line, the spec criterion or the command output that shows it. "It works" is not evidence.
   - **Out of scope** for the spec (a feature nothing uses, an unrelated refactor): say so and leave it.
   - **Needs a decision** (new dependency, schema change, conflicts with the spec): do not decide it yourself; report it to whoever gave you the task.

## Fixing

- Blockers first, then majors, then minors.
- One finding at a time: change, run its test, then the next. A batch of fixes hides which one broke something.
- A bug finding gets a test that fails without the fix.
- After the last fix, run the full gates and quote their result from this turn.

## Replying

- State what changed and where ("Fixed: rounding in `src/money.ts:42`, test added"), or why not, with the evidence.
- No performative agreement or thanks ("You're absolutely right!", "Great catch!"). The fix shows you heard it.
- Wrong after pushing back? Say so in one line and fix it.

Adapted from `receiving-code-review` in [obra/superpowers](https://github.com/obra/superpowers) (MIT, Jesse Vincent).
