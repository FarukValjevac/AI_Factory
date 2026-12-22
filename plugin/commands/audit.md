---
description: Check this project's health (build, tests, security, code quality) and pick which findings become issues. Changes no code.
allowed-tools: Bash(node *), Read, AskUserQuestion
---

!`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" init`

Run this in the background and tell the owner that it takes a few minutes:

`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" audit --no-card`

It checks a fresh copy of the committed code, runs one model review and checks its findings against the code. Change nothing in the project and fix nothing yourself. When it ends, read the `report` file its JSON names and tell the owner in plain words:

1. The verdict in one sentence: healthy, or what is wrong.
2. The ranked findings with their numbers from the report, one short line each: what it means for the project and how much work it is. Say which ones are marked as looking intentional, declined before or not confirmed, and why. Do not leave out failed checks; name checks that were skipped and why.
3. If `visibility` is not `private`, say before asking that everyone can read the issues, and that the 🔒 findings (`security`) are kept out of them. Then ask which findings should become GitHub issues (AskUserQuestion: the top 3, all, none, or their own numbers). Never pick for them.

Then record the answer, also when it is none, and show the links of the created issues:

`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" audit-pick <numbers|all|none>`

When the result lists `withheld` findings, name them and offer two ways: fix them first with `/factory:start` without an issue (recommended), or publish them. Only when the owner chooses to publish them, run `node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" audit-pick <their numbers> --publish-security`.

If the run ends with an error, show it as it is. To have an issue fixed, the owner runs `/factory:start <the issue>`.
