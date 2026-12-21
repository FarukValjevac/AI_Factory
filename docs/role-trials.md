# Role trials

A role joins the default team only when a trial shows it helps. `npm run eval -- trial <role> h --reps 2 --baseline <run1>,<run2>` runs the eval set with and without the role; the verdict is _keep_ only when the pass rate or the number of owner decisions improves beyond noise, neither gets worse, and cost per task rises by at most the trial limit (+20 %). The owner decides on Telegram: **Activate** (the role moves to `roles` and its job types in `factory/activation.yml`) or **Keep in library (inactive)** (it moves to `factory/agent-library/`, never deleted). A stopped trial continues with `--id <trial id> --resume`.

## 2026-12-20 (8 harder practice tasks, 2 runs per arm)

| Role          | Pass rate without → with | Owner decisions     | Cost per task | Verdict | Owner                                                                     |
| ------------- | ------------------------ | ------------------- | ------------- | ------- | ------------------------------------------------------------------------- |
| pm            | 88 % → 94 %              | fewer, beyond noise | −4 %          | keep    | Activate ([0005](decisions/0005-activate-pm.md))                          |
| security      | 88 % → 88 %              | no change           | +7 %          | drop    | Keep in library ([0006](decisions/0006-keep-security-in-library.md))      |
| test-engineer | 88 % → 88 %              | no change           | −9 %          | drop    | Keep in library ([0007](decisions/0007-keep-test-engineer-in-library.md)) |
| code-scout    | 88 % → 88 %              | no change           | +5 %          | drop    | Keep in library ([0008](decisions/0008-keep-code-scout-in-library.md))    |

Two runs on small tasks give a weak signal: one task (`h05-import-json`) failed in every arm. Re-trial a library role on larger work before activating it elsewhere. Results: `evals/results/trials/`, baselines `evals/results/trial-base-h-1` and `-2`.
