---
name: decision-card
description: Build and send a decision card to the owner. Use when the factory home's decisions.yml classifies an event as `ask` (merge, deploy, new dependency, spend, security exception, data deletion, scope change), for every technical question (architecture choice, escalation, contradicting rules), or to send an FYI.
---

# Decision card

A card is a JSON file the factory CLI sends to Telegram and waits on.

## Write the card

```json
{
  "event": "architecture_choice",
  "title": "Session storage for login",
  "context": "Login needs server-side sessions. Redis is already in the stack; Postgres avoids a new service.",
  "options": [
    { "label": "Redis", "detail": "fast, already deployed" },
    { "label": "Postgres table", "detail": "one less service, slower" },
    { "label": "JWT only", "detail": "stateless, logout is hard" }
  ],
  "recommended": 0,
  "owner_needed": false,
  "diagram": "graph LR; App-->Redis; App-->Postgres",
  "links": [{ "label": "PR #12", "url": "https://github.com/owner/repo/pull/12" }]
}
```

Rules (enforced by the schema): title ≤ 120 chars, context ≤ 400, 1–4 options with labels ≤ 40, `recommended` is an option index. `event` must be a name from `$FACTORY_HOME/decisions.yml`.

`owner_needed` (required for `architecture_choice`, `escalation`, `context_contradiction`): `false`, and the factory takes your recommendation at once, so recommend the safe option that keeps tests and review; or the reason only the owner can answer: the option lowers security, touches secrets or a protection rule, or needs their account, key or money.

Write for a phone: the context says what is at stake in two sentences; each option's `detail` is its main trade-off. Add a Mermaid `diagram` when structure matters (components, flows, data); skip it for yes/no choices. Link to the PR or file instead of pasting code. Never put secrets or personal data in a card.

## Send it

```sh
node <cli> decide <job folder>/decision-<n>.json
```

`<cli>` is the factory CLI's absolute path from the job prompt or the session's paths (also in `$FACTORY_CLI`); write it out, a `$` variable is not on the allowlist. The card file lives in the job folder, outside the repository; never write it into the project.

Prints one JSON line:

| `status`                  | Meaning                   | What to do                                        |
| ------------------------- | ------------------------- | ------------------------------------------------- |
| `answered`                | `option`, `index` chosen  | Continue with that option (`log`: already logged) |
| `discuss`                 | Owner replied with `text` | Revise the options and send a new card            |
| `later`                   | Owner postponed           | Pause this job                                    |
| `paused`                  | Timeout                   | Pause; never pick an option                       |
| `not_needed`              | Policy says fyi/never     | Continue                                          |
| `not_configured` (exit 3) | No Telegram               | Ask with AskUserQuestion using the same options   |

FYI: `node <cli> notify <event> "<text>"`. Batch FYIs into one message per run.
