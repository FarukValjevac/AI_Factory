# AI Factory

A multi-agent software factory: a small team of AI agents that plans, builds, tests and reviews software, gated by checks that run as code. The owner steers it from Telegram.

> Status: planning. Work is tracked on the [project board](https://github.com/users/FarukValjevac/projects/16) and in [issues](https://github.com/FarukValjevac/AI_Factory/issues).

## Principles

- **Verifiable:** every change passes CI gates (format, lint, typecheck, tests, secret and dependency scans). An eval set measures whether the factory is getting better.
- **Small core, grown by evidence:** four roles to start (Lead, Implementer, Reviewer, Clerk). A new role is kept only if the eval scores improve with it.
- **Handoffs through files:** specs, plans, reviews and decisions live in the repo, not in chat.
- **Owner in the loop from the phone:** decisions and approvals arrive as Telegram cards and are logged in the repo.
- **Cost-aware:** cache-friendly context ordering, per-call usage logging, and cost tracked per completed task.

## Roadmap

| Phase             | Stories                                                                                                                                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 · Foundation    | [US-01](https://github.com/FarukValjevac/AI_Factory/issues/1) repo and gates · [US-02](https://github.com/FarukValjevac/AI_Factory/issues/8) core agents · [US-03](https://github.com/FarukValjevac/AI_Factory/issues/15) skills and golden examples |
| 1 · Phone control | [US-04](https://github.com/FarukValjevac/AI_Factory/issues/20) Telegram decisions                                                                                                                                                                    |
| 2 · Verifiability | [US-05](https://github.com/FarukValjevac/AI_Factory/issues/25) evals and scorecard · [US-06](https://github.com/FarukValjevac/AI_Factory/issues/30) cost and caching                                                                                 |
| 3 · Scale         | [US-07](https://github.com/FarukValjevac/AI_Factory/issues/35) headless runs · [US-08](https://github.com/FarukValjevac/AI_Factory/issues/40) new roles · [US-09](https://github.com/FarukValjevac/AI_Factory/issues/46) self-improvement            |
| v1                | [US-10](https://github.com/FarukValjevac/AI_Factory/issues/50) acceptance run                                                                                                                                                                        |

## Usage

Requires Node.js ≥ 22. Work inside the repo with [Claude Code](https://code.claude.com); it picks up `AGENTS.md`, the hooks and (as they land) the agents and skills automatically.

### 1. Install and run the gates

```sh
npm ci
npm run check   # format, lint, typecheck, tests, context budgets: the same gates CI runs
```

| Command                              | What it does                                                  |
| ------------------------------------ | ------------------------------------------------------------- |
| `npm run format`                     | Format all files with Prettier                                |
| `npm run lint`                       | ESLint                                                        |
| `npm run typecheck`                  | `tsc --noEmit` (strict)                                       |
| `npm test`                           | Vitest                                                        |
| `npm run context:check -- --verbose` | Tokens per context file against `factory/context-budgets.yml` |

### 2. Work on an issue

1. Pick an issue from the [board](https://github.com/users/FarukValjevac/projects/16).
2. `git switch -c <issue>-<slug>` from an up-to-date `main`.
3. Change, then `npm run check`.
4. Open a PR titled `<prefix>: <subject>` with `Closes #<issue>` in the body. CI must be green to merge.

### 3. What runs automatically

- **While editing (Claude Code hooks):** every edited file is formatted; TypeScript edits are typechecked and errors are sent back to the agent. Commits and pushes on `main` are blocked, as is access to `.env*` and key files.
- **On every PR (GitHub Actions):** quality gates, context budgets, secret scan (gitleaks), dependency audit, PR title and issue-link guardrail.
- **Weekly:** Dependabot updates for npm and GitHub Actions; scheduled security scan.

### 4. Context budgets

Each context file has a token budget in `factory/context-budgets.yml`. Set `ANTHROPIC_API_KEY` for exact counts via the token-counting API; without it the check uses a conservative estimate. When a file is over budget, trim it or move details into a skill.

## Documents

- [docs/PLAN.md](docs/PLAN.md): the v1 plan
- [docs/adr/](docs/adr/): architecture decisions (first one: [TypeScript as the first stack](docs/adr/0001-first-stack.md))

## Workflow

Every change starts as an issue, lives on its own branch (`<issue>-<slug>`), and lands through a pull request with a prefixed title (`feat:`, `fix:`, `docs:` …), `Closes #<n>` and green CI.
