---
description: Settle this project's formalities with the owner before the first job (stack, platforms, hosting, login, privacy, budget, quality bar, approvals, license). Safe to run twice.
allowed-tools: Bash(node *), AskUserQuestion
---

!`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" init`

These kickoff questions are still open (JSON from `factory kickoff --list`):

!`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" kickoff --list`

If the status is `complete`, say so and stop. Otherwise ask the owner every open question, four per AskUserQuestion call, in the order given: the question's title and context as the question, its options as the choices with the `recommended` one first and marked "(Recommended)". Do not answer any question yourself and do not skip one. Record each answer, the owner's own words when they typed one, with:

`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" kickoff-answer <id> "<answer>"`

When the owner wants to answer on the phone instead, run `node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" kickoff` (sends each open question to Telegram as a decision card). The answers are kept in `kickoff.md` in the project's factory home (the `file` in the JSON), never in the repository: there is nothing to commit. Finally tell the owner to put the budget answer into `activation.yml` in that home: jobs do not start before the kickoff is complete.
