# Review: task 1

Spec: `spec.md` · Diff: `git diff main...104-run-issue-statuses`

## Verdict

changes-requested

## Findings

Category (blockers and majors): see `factory/templates/failure-triage.md`.

| Severity | Category  | Location | Finding | Suggested fix |
| -------- | --------- | -------- | ------- | ------------- |
| major    | knowledge | PR #125, check `Agent and skill gate` (`.github/workflows/factory-gate.yml` on main) | CI is red on head `579dca5`. The `Factory gate` workflow came in with #124, which merged to main at 14:26 UTC, after this branch was cut (local `main` and the merge base are `9452ab0`, which has no gate). The check runs on the PR's merge ref and failed in 14 s. This session's allowlist blocks `gh run view`, so I could not read the log. The PR changes none of the gated paths or prefix files (`factory/context-budgets.yml:23-29` does not list `README.md`), so the gate should pass on its own logic. Likely cause, not confirmed: `pull_request.base.sha` is still the pre-#124 main, so `scripts/gate-pr.ts` compares old prefix files with the merge ref. #124 grew `AGENTS.md`, so the gate sees "Adds N tokens to the prefix files" and fails because the body has no `Budget:` line. "Approve" requires green gates. | Merge `main` into the branch (it merges cleanly: `mergeStateStatus` is `UNSTABLE`, not `DIRTY`), push, and re-check. If it is still red, read `gh run view <run> --log-failed`. If the error is the prefix-token growth from #124, do not add a made-up `Budget:` line: escalate it to the Lead as a gate defect (compare against the merge base, not `base.sha`). |
| minor    | -         | `README.md:52` | The new text "the `Paused: …` line" contains the literal `Paused: ` (with a trailing space). `classifyRun` marks a run as `paused` if that string appears anywhere in the stream (`src/jobs/job.ts:145`), and file contents read by the agent appear in the stream-json stdout. A job that reads `README.md` and then fails for another reason (for example an API error) would be reported as `paused` (exit 5, no retry, comment "waiting for your answer on Telegram"). The same risk already exists for `src/decisions/permission.ts` and `job.ts` (so it is out of scope to fix here), but the README is read far more often. | Write it without the trailing space after the colon, e.g. "the line starting with `Paused:` in the last `attempt-<n>.jsonl`". |

Round-2 findings: all fixed. The `paused` row no longer claims the comment names the cause; it says the comment always says "waiting for your answer on Telegram" and points to the attempt file (`README.md:52`, matching `job.ts:210`). "The turn limit" is gone, and the empty-attempt / stderr hint is in (`README.md:55`, matching `scripts/factory.ts:216`). The red-Actions clause was added (`README.md:47`, matching `factory-job.yml:77-79`).

Checked against the code, correct: the five statuses (`job.ts:20`); the JSON fields (`job.ts:22-30`); exit `0/5/1` (`scripts/factory.ts:238`), `2` (`:186-190`), and exit `1` with no stdout when `gh api` throws (`:191-196,226-228`). `done`: PR link or "no pull request was found" (`job.ts:206,209`). `paused`: a timeout or _Later_ clears the card (`src/decisions/ask.ts:53-55,71-73`) and interrupts the run (`permission.ts:72-79`); no Telegram (`bridge.ts:29`, `permission.ts:95-99`); bridge failure (`.claude/hooks/permission-bridge.mjs:16-33`). Since #121, harmless off-allowlist calls are denied without pausing (`bridge.ts:26`), so the README's "needed approval" wording is right. The paused attempt is the last one (`job.ts:145,194`). `budget_exceeded`: the min of the job cap and today's remaining budget (`job.ts:143,180-183`). `refused_daily_cap`: no run folder or ledger entry, UTC day (`job.ts:150,155-169`). `failed`: after `1 + max_retries` attempts (`job.ts:179`; keys in `factory/activation.yml:11-14`). Re-labelling is needed because the trigger is `issues: labeled` (`factory-job.yml:5-7`). Logs and artifact: `job.ts:125,171,187,197`, `factory-job.yml:87-92`. Links: Step 3, Step 4 and `docs/telegram.md` exist.

Security baseline: docs-only change. Secrets are named but no values are shown; there is no new input, access, dependency, logging or network surface. Nothing to flag.

## Acceptance criteria

- [x] All five statuses in Step 2, each with meaning and what to do: met (`README.md:51-55`, each claim checked above).
- [x] Exit codes `0`, `5`, `1` mapped to statuses, matching `scripts/factory.ts`: met (`README.md:51-55` vs `scripts/factory.ts:238`; `2` at `README.md:57` vs `:187-189`).
- [x] Log location documented (run folder, `attempt-<n>.jsonl`, `usage.jsonl`, ledger, `factory-run-<issue>` artifact): met (`README.md:59`).
- [ ] `npm run check` passes: met locally (format, lint, typecheck, 199/199 tests, context budgets). On PR #125, Quality gates, Dependency audit, Secret scan and title-and-issue pass; `Agent and skill gate` fails (major above). Not green.
- [x] Only `README.md` and the job folder change, under ~300 lines: met (5 files, README +13; the rest is spec, plan, review-1, review-2).

Owner flags: none for this change (no new dependency, schema change or security exception). For the Lead: if the gate failure turns out to be the stale `base.sha` comparison, that is a defect in the gate from #124 that will hit every PR opened before that merge.
