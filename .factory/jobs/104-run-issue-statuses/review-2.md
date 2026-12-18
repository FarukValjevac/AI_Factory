# Review: task 1

Spec: `spec.md` · Diff: `git diff main...104-run-issue-statuses`

## Verdict

changes-requested

## Findings

Category (blockers and majors): see `factory/templates/failure-triage.md`.

| Severity | Category  | Location       | Finding | Suggested fix |
| -------- | --------- | -------------- | ------- | ------------- |
| major    | knowledge | `README.md:52` | "(the comment says which)" is not true. The 🏭 comment headline for `paused` is always "Paused: waiting for your answer on Telegram." (`src/jobs/job.ts:210`), even when Telegram is not configured or the bridge failed. The only other text is `summary`, which is the `result` field of the final result event (`src/evals/run.ts:174`). The hook's `Paused: …` message is in a `user`/tool-result event in the stream, not in that field: see the fixture at `src/jobs/job.test.ts:50`, whose result event has no `result`, so the summary is empty. The owner who has no Telegram reads "waiting for your answer on Telegram" and is then told by the README that the comment names the cause. The spec's facts do not make this claim. | Replace "(the comment says which)" with something like: "The comment always says 'waiting for your answer on Telegram'; the real cause is the `Paused: …` line in the last `attempt-<n>.jsonl`. A timed-out card also sends '⏸ Paused: no answer for …' on Telegram (`src/decisions/ask.ts:72`)." |
| minor    | -         | `README.md:55` | `failed` lists "the turn limit" as a cause, but no turn limit is set for jobs: `buildJobArgs` passes no `--max-turns` (`src/jobs/job.ts:106-123`) and no agent sets `maxTurns`. Also, Claude's stderr is inherited, not written to the attempt file (`scripts/factory.ts:216`). If `claude` is missing or dies before it streams anything, `attempt-<n>.jsonl` is empty and the cause is only in the terminal or Actions step log. | Drop "the turn limit". Add: "if it is empty, read the command's stderr (in Actions, the *Run the job* step log)". |
| minor    | -         | `README.md:47` | In Actions, any non-zero exit (`5` paused, `1` budget, cap or failed) makes the *Run the job* step and the workflow run red (`.github/workflows/factory-job.yml:77-79`). An owner who sees a red run may think it crashed when it only paused. | Optional, one clause: "In GitHub Actions any exit other than `0` shows the workflow run as failed; the comment and status tell you why." |

Round-1 findings: the `paused` meaning and action now say the card is gone and nothing resumes. Label removal, the `failed` cause, exit `1` with empty stdout, midnight UTC and "each started run" are all fixed and match the code. The spec's `paused` fact was corrected.

Checked against the code, correct: statuses (`job.ts:20`); exit codes `0/5/1` (`scripts/factory.ts:238`) and `2` (`:186-190`); exit `1` with no JSON on a `gh api` throw (`:191-196,226-228`); `paused` paths, i.e. timeout and *Later* clear the buttons (`ask.ts:53-55,71-73`), interrupt (`permission.ts:72-79`), no Telegram (`permission.ts:95-99`), bridge failure (`permission-bridge.mjs:16-33`); `budget_exceeded` via `--max-budget-usd` and the min of the job and remaining-day caps (`job.ts:143,180-183`); `refused_daily_cap` with no run folder or ledger entry and a UTC day (`job.ts:150,155-169`); `failed` = all `1 + max_retries` attempts failed (`job.ts:179-195`); budget keys exist (`factory/activation.yml:11-14`); re-label needed because the trigger is `issues: labeled` (`factory-job.yml:5-7`); logs and artifact (`job.ts:125,171,187,197`; `factory-job.yml:87-92`); JSON fields (`job.ts:22-30`); links `docs/telegram.md`, Step 3, Step 4 exist.

Security baseline: docs-only change. Secrets are named, never valued; no input, access, dependency or network surface changes. Nothing to flag.

## Acceptance criteria

- [ ] All five statuses in Step 2, each with meaning and what to do: not met. All five are in `README.md:51-55` with an action each, but the `paused` meaning sends the owner to the comment for a cause it never states (major above).
- [x] Exit codes `0`, `5`, `1` mapped to statuses, matching `scripts/factory.ts`: met (`README.md:51-55` vs `scripts/factory.ts:238`; `2` at `README.md:57` vs `:187-189`).
- [x] Log location documented (run folder, `attempt-<n>.jsonl`, `usage.jsonl`, ledger, `factory-run-<issue>` artifact): met (`README.md:59`; `job.ts:125,171,187,197`; `factory-job.yml:87-92`).
- [ ] `npm run check` passes: met locally (format, lint, typecheck, 199/199 tests, context budgets). On PR #125, CI "Quality gates" is still `IN_PROGRESS` on head `63c17c9`. Dependency audit, Secret scan and title-and-issue passed. Not green on CI yet.
- [x] Only `README.md` and the job folder change, under ~300 lines: met (4 files: README +13, job folder spec/plan/review-1).

Owner flags: none (no new dependency, schema change or security exception).
