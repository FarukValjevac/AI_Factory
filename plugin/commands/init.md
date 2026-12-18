---
description: Set up this repository for the AI factory (policy files, templates, CLI). Safe to run twice.
allowed-tools: Bash(node *)
---

!`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" init`

Report what was copied and what was kept. Then tell the owner they can edit `factory/decisions.yml` (what needs their approval) and `factory/activation.yml` (roles, caps, budgets) for this project, and start work with `/factory:start <request>`.
