# Agent library

Every agent the factory has made, kept for good. Nothing here is loaded by default: a project loads a library agent only when its activation (`activation.yml` in its factory home) names it under `roles` and in a job type. Agents that jobs create go to the owner's home library (`~/.local/share/ai-factory/agent-library/`); the reviewed ones live here.

Each file is a Claude Code agent (frontmatter `name`, `description`, optional `tools`, `model`) plus library notes: `added`, `origin`, `trial` (what its trial showed). A role that did not help in its trial stays here, inactive, for another project or a later model.

`node factory/bin/factory.mjs agents list | search <words> | show <name> | add <agent.md>`
