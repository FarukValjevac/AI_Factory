# Spec: Explain run-issue exit codes and job statuses in the README

Source: https://github.com/FarukValjevac/AI_Factory/issues/104

## Outcome

As the owner, I want the README owner guide to tell me what `npm run factory -- run-issue <n>` reports, so that I know whether a job worked, what to do next, and where to look when it did not.

## Facts from the code (source of truth)

- Statuses: `JobStatus` in `src/jobs/job.ts`: `done`, `paused`, `budget_exceeded`, `refused_daily_cap`, `failed`. Meanings: `done` = run finished (PR link in the issue comment, or "no pull request was found"); `paused` = the run stopped because it needed the owner's approval and did not get it: the card went unanswered or was answered _Later_ (its buttons are then cleared), Telegram is not configured (no card sent), or the approval bridge failed (no card sent). Nothing resumes a paused job: the owner re-runs it and answers the new card while it is open, or sets up Telegram first (`docs/telegram.md`); `budget_exceeded` = stopped at `budgets.job_max_usd` (or the remaining daily budget); `refused_daily_cap` = not started because `budgets.daily_max_usd` was already spent today; `failed` = crashed after `1 + max_retries` attempts.
- Exit codes: `scripts/factory.ts` `run-issue`: `0` for `done`, `5` for `paused`, `1` for `budget_exceeded`, `refused_daily_cap` and `failed`. Also `2` for a missing or invalid issue number (usage error). A crash of the command itself (e.g. a failing `gh api` call) also exits `1`, with no JSON and no issue comment.
- Re-running from GitHub: the workflow fires when the `factory` label is added, so the owner removes and re-adds it. `refused_daily_cap` writes no run folder and no ledger entry; the day is the UTC day.
- Output: a JSON result on stdout (`issue`, `status`, `attempts`, `costUsd`, `summary`, `pullRequest`, `cacheBreaks`) and a 🏭 comment on the issue.
- Logs: `.factory/runs/<issue>-<timestamp>/attempt-<n>.jsonl` (raw Claude stream per attempt) and `usage.jsonl` (per-call usage); spend in `.factory/runs/ledger.jsonl`. In GitHub Actions, `.factory/runs/` is uploaded as artifact `factory-run-<issue>` (14 days).

## Acceptance criteria

- [ ] `README.md`, in the owner guide (`## Usage` → Step 2), lists all five statuses (`done`, `paused`, `budget_exceeded`, `refused_daily_cap`, `failed`), each with what it means and what the owner should do. Check: grep finds each status name in the Step 2 section.
- [ ] The exit codes `0`, `5`, `1` are documented with the statuses they map to, matching `scripts/factory.ts`.
- [ ] The log location `.factory/runs/` is documented: per-run folder `<issue>-<timestamp>/` with `attempt-<n>.jsonl` and `usage.jsonl`, the ledger, and the `factory-run-<issue>` Actions artifact.
- [ ] `npm run check` passes (format, lint, typecheck, tests, context budgets).
- [ ] Only `README.md` and this job folder change; under ~300 changed lines.

## Out of scope

- Changing statuses, exit codes or logging behaviour.
- Other README steps.

## Assumptions

- Exit code `2` (bad issue number) is documented too, as a one-liner: it is real behaviour and harmless to state; the issue lists only 0, 5, 1.
- Format is a compact table under Step 2's existing bullets, not a new section, to keep the guide short.
- Job type: `feature` (docs change); one implementer.
