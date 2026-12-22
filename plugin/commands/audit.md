---
description: Check this project's health (build, tests, security, code quality) and pick which findings become issues. Changes no code.
allowed-tools: Bash(node *), Read, AskUserQuestion
---

!`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" init`

Run this in the background and tell the owner that it takes a few minutes:

`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" audit --no-card`

It checks a fresh copy of the committed code and runs one model review. Change nothing in the project and fix nothing yourself. When it ends, read the `report` file its JSON names and tell the owner in plain words:

1. The verdict in one sentence: healthy, or what is wrong.
2. The ranked findings with their numbers from the report, one short line each: what it means for the project and how much work it is. Do not leave out failed checks; name checks that were skipped and why.
3. Ask which findings should become GitHub issues (AskUserQuestion: the top 3, all, none, or their own numbers). Never pick for them.

Then record the answer, also when it is none, and show the links of the created issues:

`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" audit-pick <numbers|all|none>`

If the run ends with an error, show it as it is. To have an issue fixed, the owner runs `/factory:start <the issue>`.
