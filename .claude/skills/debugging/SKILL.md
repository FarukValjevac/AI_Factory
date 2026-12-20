---
name: debugging
description: Find the root cause before fixing. Use for any failing test, red gate or CI run, bug report or unexpected behaviour, before you change code to make it pass, and again whenever a fix did not work.
---

# Debugging

Root cause first; a fix for a symptom you do not understand is a guess.

## Find the cause

1. **Read the error:** the whole message and stack trace. It often names the cause.
2. **Reproduce it** with one command that fails every time. Cannot? Gather evidence (logs, inputs, environment); do not guess.
3. **Check what changed:** `git diff main...HEAD`, recent commits, dependencies, config.
4. **Trace back** the bad value to where it first goes wrong and fix it there, not where it surfaces. Across components (CI → script → app), check what enters and leaves each boundary.
5. **Compare** with similar code in the repo that works; list every difference.

## Fix it

1. **One hypothesis:** "X causes it because Y". Test it with the smallest change, one variable at a time. Wrong? Undo it and form a new one; never stack fixes.
2. **A failing test first** that reproduces the bug, then the fix. Run the test without the fix once and see it fail, or it proves nothing.
3. **One fix** for the cause. No "while I'm here" changes.
4. **Verify:** the new test, then the full gates.

## Stop after 3 failed fixes

If three fixes did not work, or each one breaks something elsewhere, the approach or design is likely wrong. Do not try a fourth. Stop and report to whoever gave you the task: the symptom, what you tried, what each attempt showed, and the design question. Owner decisions go through a decision card, never a question in chat.

## Evidence, not belief

- Say "fixed" or "passes" only with the command's output from this turn: the command and its result (e.g. `npm run check`: 41 passed, 0 failed). "Should pass" is not a result.
- A gate you did not run is reported as not run, a red one as red.

Adapted from `systematic-debugging` in [obra/superpowers](https://github.com/obra/superpowers) (MIT, Jesse Vincent).
