# Adding a role

A new role joins the factory only when the eval set shows it helps. Every extra role costs tokens and coordination, so "it seems useful" is not enough. This is the protocol; `npm run eval -- trial` runs the comparison and the owner makes the call.

## 1. Hypothesis

Write down, in the trial issue, what the role should improve and on which scorecard metric: pass rate, owner decisions per task, or cost per task. Example: "A Code Scout on Haiku answers the Lead's codebase questions, so cost per task falls with no drop in pass rate."

## 2. Role file

Draft `.claude/agents/<role>.md` like the existing roles: front matter (`name`, `description`, `model`, `effort`, `tools`), a short flow, and at most 7 bullets under `## Must`. `npm run context:check` enforces the 1000-token budget, the bullet limit, and no dates or ids in the file.

## 3. Trial entry

Add the role under `trials` in `factory/activation.yml`, not under `roles`:

```yaml
trials:
  code-scout:
    { level: L1, job_types: [feature, bug_fix], issue: 45, hypothesis: "Cuts cost per task; pass rate holds" }
```

`src/config/activation.ts` validates it: a trial role cannot also be a core role, its job types must exist, it needs a hypothesis and an agent file, and no job type may list it. The Lead never uses a role under `trials`, so merging a trial branch changes no real job.

## 4. Trial run

```sh
npm run eval -- trial code-scout --reps 3                         # all tasks, 3 runs per arm
npm run eval -- trial code-scout b0 f0 --reps 2                   # a subset of tasks
npm run eval -- trial code-scout --baseline base-1,base-2,base-3  # reuse existing runs as the "without" arm
npm run eval -- trial code-scout b01 --reps 1 --dry-run           # wiring check: no model calls, no usage
```

Both arms run the same tasks the same number of times:

- **without**: the factory as it is; the role file is left out of the eval copy.
- **with**: in the eval copy only, the role becomes a core role in its trial job types.

Results go to `evals/results/trials/<role>-<stamp>/`: each run with its scorecard, `verdict.json` and `card.json`. A real trial uses plan usage (about $1 of API-equivalent cost per task per run), so start small.

## 5. Verdict

`trialVerdict` in `src/evals/trial.ts` says **keep** only when all of these hold, with thresholds in `factory/ablation.yml`:

- the pass rate rises, or owner decisions per task fall, beyond noise (noise is the larger of the minimum effect and the two arms' spreads, as in ablation);
- neither of them gets worse beyond noise;
- cost per task rises by at most `trial.max_cost_increase`.

Anything else is **drop**. Protected tasks (seeded vulnerabilities) count in the pass rate like the others; a security role should also show it catches them in its trial report.

## 6. Owner decision

The verdict is a recommendation. Send the card: `npm run factory -- decide evals/results/trials/<id>/card.json` (event `agent_or_skill_change`, always `ask`). The answer is logged in the factory home's `decision-log/` (copy it to `docs/decisions/` without your user id for the merge gate).

## 7. Record the outcome

In the trial's pull request, link the decision log and the trial issue, then:

- **Keep**: move the role from `trials` to `roles` and add it to the job types' `roles`.
- **Drop**: delete the role file and the `trials` entry. Write what was learned in `factory/lessons.md`.
