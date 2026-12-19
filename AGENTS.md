# AGENTS.md

AI Factory: a multi-agent software factory. TypeScript (strict) on Node ≥ 22. Plan: `docs/PLAN.md`.
This file is an index: must-know facts and pointers. Details live in skills and docs. Keep it within its token budget.

## Commands

| Command                                             | Use                                                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `npm ci`                                            | Install                                                                                                      |
| `npm run check`                                     | All gates CI runs: format, lint, typecheck, tests, context budgets                                           |
| `npm run format`                                    | Prettier, write                                                                                              |
| `npm run lint` / `npm run typecheck` / `npm test`   | Single gates                                                                                                 |
| `npm run context:check -- --verbose`                | Token budget per context file                                                                                |
| `npm run factory -- decide <card.json>`             | Send a decision card to the owner, wait, log the answer in the factory home                                  |
| Evals: validate / run / score / ablate / role trial | `npm run eval -- validate` · `run [prefix] --name <run>` · `score <run>` · `ablate <piece>` · `trial <role>` |
| Cache-break check on a usage log (FYI to the owner) | `npm run factory -- usage-check <task>.usage.jsonl`                                                          |

Run `npm run check` before every pull request. Never open a PR on red.
Changed `scripts/` or `src/`? Run `npm run build:bin`: CI checks the generated `factory/bin/factory.mjs` (jobs get its absolute path).

## Layout

- `src/`: factory code (`context/`: token budgets, `config/`: config schemas, `decisions/`: policy, cards, diagrams, `telegram/`: Bot API client, `learning/`: Coach, Gardener). Tests next to code as `*.test.ts`; hook tests in `tests/`.
- `scripts/`: CLI entry points run with `tsx`.
- `.claude/agents/`: roles `lead` (run as main session: `claude --agent lead`), `implementer`, `reviewer`, `clerk`; weekly `coach` and `gardener` (`npm run factory -- coach|garden`).
- `.claude/skills/decision-card/`: the only local skill (it calls this repo's CLI). `testing-strategy`, `security-baseline`,
  `stack-typescript` come from the owner's `faruk-agent-skills` marketplace (plugin `engineering-standards`); change them there.
- `factory/`: `activation.yml` (roles per job type, roles on `trials`, caps, escalation), `context-budgets.yml`, `templates/` (spec, plan, review, failure triage), `golden-examples/`. Validated by tests.
- Plugin: `.claude-plugin/` (manifest + marketplace `ai-factory`), `plugin/` (commands `/factory:init`, `/factory:start`; `hooks.json`, kept equal to `.claude/settings.json` hooks by a test). `factory/bin/factory.mjs` is generated: never edit it.
- Factory home per project (`src/projects/home.ts`): config, notes, runs, decision log; never in the project (lesson 42).
- `.claude/settings.json` + `.claude/hooks/`: hooks (below).
- `docs/`: plan, ADRs (`docs/adr/`), branch protection, adding a role (`adding-roles.md`: trial before keep).
- `.github/workflows/`: `ci.yml`, `security.yml`, `pr-guardrail.yml`, `factory-job.yml`, `factory-gate.yml`, `agent-coach.yml`, `context-gardener.yml` (weekly).

## Workflow

- Every change starts as a GitHub issue, lives on branch `<issue>-<slug>`, lands via PR with `Closes #<n>` (skill: `github-story-to-merge`, from the owner's `faruk-agent-skills` marketplace, enabled in `.claude/settings.json`).
- PR titles and commits use a prefix: `feat:` `fix:` `test:` `docs:` `refactor:` `ci:` `chore:`.
- One concern per PR. Unrelated fixes become new issues.
- A PR that delivers a step in the README owner guide (`Usage`) flips it from 🚧 to ✅ and updates the instructions.
- Squash-merge only on green CI. `main` has no server-side protection yet (free plan): see `docs/branch-protection.md`.

## Hooks (enforced, not optional)

- After Edit/Write: Prettier on the file; `tsc --noEmit` for `.ts` (errors come back to you).
- Blocked: `git commit`/`git push` on `main`, pushes to `main`, reading or editing `.env*` (except `.env.example`) and key files.
- Parallel implementers: at most `caps.max_parallel_implementers` at once; a second one needs `isolation: "worktree"`. Force pushes are blocked.
- Headless runs (`FACTORY_HEADLESS=1`): a risky permission request (delete, merge, dependency, deploy) becomes a Telegram card; no answer or no Telegram pauses the run. Other off-allowlist calls are refused. Interactive sessions keep the normal dialog.

## Context rules

- Budgets in `factory/context-budgets.yml`; CI fails when exceeded. Role files: at most 7 bullets under `## Must`.
- PR body lines checked by CI (`factory-gate.yml`): `Budget: <why>` when prefix files grow (one in, one out); for agents, skills or golden examples also `Eval: evals/results/<run>/scorecard.md` (vs baseline, no regression) and `Approval: docs/decisions/<file>.md` (owner approved `agent_or_skill_change`).
- Where a rule belongs: **hook or CI** if code can enforce it, **skill** if it is know-how, **Reviewer** if it needs judgment. Do not add enforceable rules to markdown.
- Stable content first, volatile last: `context:check` fails on dates, times, ids or command output in prefix files. Rules: `docs/context-and-caching.md`.

## Pitfalls

- Shell scripts: use `set -eo pipefail`; `cmd | tail` hides a failing `cmd`.
- Proving a gate: open a throwaway PR that must fail, check it fails for the right reason, close it.
- `a && b` does not trip `set -e`: gate on exit codes with `if cmd; then`.
- Eval runs copy `.claude/` and `factory/` from the checkout per task: during a run, work in a git worktree.
- Recorded agent output holds local paths and session ids: strip it to the needed fields before committing.
- More lessons, with evidence: `factory/lessons.md` (cold context, read when improving the factory).
