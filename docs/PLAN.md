# AI Factory: v1 plan

The plan version 1 was built from, kept as it was. All phases are done; what came after is in the [roadmap](../ROADMAP.md).

Scope: software only. A growth/ads team can come later on the same base.
Principle: every claim the factory makes is checked by code, an eval, or the owner.
Tracking: one user story per section below, on the [project board](https://github.com/users/FarukValjevac/projects/16).

## Phase 0: Foundation (US-01, US-02, US-03)

- Repo with `AGENTS.md` as an index (real commands, layout, pitfalls), details in skills
- CI gates: format, lint, typecheck, tests, secret and dependency scans, PR guardrail
- Context budgets enforced in CI (token budget per context file, ≤ 7 must-dos per role)
- Four roles: Lead (Opus, high), Implementer (Opus, medium), Reviewer (Opus, high, clean context), Clerk (Haiku); the `opus` and `haiku` aliases always mean the newest version
- Handoffs through files: `spec.md`, `plan.md`, `review.md`
- Starter skills: `testing-strategy`, `security-baseline`, `stack-typescript`; golden examples
- Hooks: format and typecheck after every edit; block commits and pushes on `main`

## Phase 1: Phone control (US-04)

- Telegram channel plugin with permission relay; only the owner's user ID on the allowlist
- `factory/decisions.yml`: what needs the owner, what is FYI, what never; timeouts pause, never auto-pick
- Decision cards with options, a recommendation and a diagram; every answer logged in `docs/decisions/`

## Phase 2: Verifiability (US-05, US-06)

- Eval set of tasks with machine-checkable pass conditions, including seeded security cases
- Eval runner, scorecard (pass rate, gates, reviewer findings, overrides, cost per completed task, cache hit rate)
- Ablation runner: remove a piece of context, re-run, keep it only if the score drops
- Cache-friendly prompt order (tools → standards → repo context → task, append-only), usage log per call, cache-break alert

## Phase 3: Scale (US-07, US-08, US-09)

- Headless runs from a `factory` issue label, with Telegram approvals and hard budgets
- Up to 4 parallel implementers in worktrees
- New roles only when the evals show they help (PM, Test Engineer, Security, Code Scout trials)
- Weekly Agent Coach (failures → context/skill/golden-example fixes) and Context Gardener (dedupe, freshness, contradictions); one in, one out

## v1 done-criteria (US-10)

- The eval set runs end to end; ≥ 80% of tasks pass all gates without owner edits
- Every decision reached the owner on Telegram and is logged in the repo
- Cost per completed task is known and stable across two runs
