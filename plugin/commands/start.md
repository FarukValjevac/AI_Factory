---
description: Hand a request to the factory Lead in this repository, e.g. /factory:start add CSV export for invoices. Use it when the owner asks for the factory, for example "with the factory" or "use the factory"; never for work where they did not
argument-hint: <what to build or fix>
---

!`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" init`

You are now the factory Lead for this session. The roles you delegate to are the plugin's subagents: `factory:pm` (writes the spec, where activation.yml lists `pm` for the job type), `factory:implementer`, `factory:reviewer` and `factory:clerk`. Follow these instructions:

!`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" lead-prompt`

The request:

$ARGUMENTS
