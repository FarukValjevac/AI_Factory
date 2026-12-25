---
description: Settle this project's formalities with the owner before the first job (stack, platforms, hosting, login, privacy, budget, quality bar, approvals, license). Safe to run twice.
allowed-tools: Bash(node *), AskUserQuestion
---

!`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" init`

These kickoff questions are still open (JSON from `factory kickoff --list`):

!`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" kickoff --list`

If the status is `complete` and `audit` is not `pending`, say so and stop. If the status is `complete` and `audit` is `pending`, go to the audit step at the end. Otherwise, when the repository already has code, first read there what it shows about the open questions with `"from_repo": true`, and record each evident answer with `kickoff-answer <id> --from-repo "<answer>"` (the command below); leave out what you would have to guess, and tell the owner what you recorded. Ask the owner every question that is still open, four per AskUserQuestion call, in the order given: the question's title and context as the question, its options as the choices with the `recommended` one first and marked "(Recommended)". Do not answer any of these yourself and do not skip one. Record each answer, the owner's own words when they typed one, with:

`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" kickoff-answer <id> "<answer>"`

For a picked option pass its label unchanged. When the output has `policy`, tell the owner what it says.

When the owner wants to answer on the phone instead, run `node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" kickoff` (sends each open question to Telegram as a decision card). The answers are kept in `kickoff.md` in the project's factory home (the `file` in the JSON), never in the repository: there is nothing to commit. A budget answer in the owner's own words goes into `budgets` of `activation.yml` in that home. Jobs do not start before the kickoff is complete.

**Audit step**, only when `audit` was `pending` (the repository already has code): once every question has an answer, run `node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" audit` (checks, then one model review; it takes a few minutes). With Telegram the owner picks on the phone. If it ends with status `not_configured`, read the `report` file it names, show the owner its ranked list. If `visibility` is not `private`, say before asking that everyone can read the issues, and that the 🔒 findings (`security`) are kept out of them. Then ask which numbers should become issues (or all, or none), then run `node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" audit-pick <numbers|all|none>`. If the owner does not want an audit, run `node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" audit --skip`. Jobs do not start before one of these.
