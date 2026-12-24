---
description: Set up this project's factory home (policy files, templates) outside the repository. Safe to run twice.
allowed-tools: Bash(node *)
---

!`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" init`

If `missing` lists anything, tell the owner that first: each entry says what to do. Then report the home path and what was copied, kept and `updated` there (newer factory defaults; the owner's own edits always stay) and what `notes` says; nothing is written into the repository, except a `.claude/skills` link when it has a `skills/` folder. Then tell the owner they can edit `decisions.yml` (what needs their approval) and `activation.yml` (roles, caps, budgets) in that home, and start work with `/factory:start <request>`.
