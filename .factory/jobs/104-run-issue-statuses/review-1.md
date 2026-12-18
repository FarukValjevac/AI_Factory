# Review: task 1

Spec: `spec.md` · Diff: `git diff main...104-run-issue-statuses`

## Verdict

changes-requested

## Findings

Category (blockers and majors): see `factory/templates/failure-triage.md`.

| Severity | Category  | Location        | Finding | Suggested fix |
| -------- | --------- | --------------- | ------- | ------------- |
| major    | knowledge | `README.md:52`  | The `paused` row says "Waiting for your answer on a Telegram decision card" and "Answer the card (Step 3), then re-run the job". In the code, `paused` is only reported after the run has stopped, and by then the card can't be answered: `askOwner` clears the buttons on timeout or "later" (`src/decisions/ask.ts:53-55,71-73`) and the hook interrupts the run (`src/decisions/permission.ts:72-79`). Two other paths report `paused` with no card at all: Telegram not configured (`permission.ts:95-99`) and the approval bridge failing (`.claude/hooks/permission-bridge.mjs:16-33`). Nothing resumes a paused job. The owner gets advice they can't follow, and the setup cases are hidden. The spec's "facts" copied the comment headline (`src/jobs/job.ts:210`) rather than the pause paths. | Meaning: "Stopped: a decision card got no answer in time (or *Later*), or the run needed approval but Telegram is not configured / the approval bridge failed (the comment summary says which)". What to do: "Re-run the job and answer the new card while it is open (Step 3); if no card arrived, set up Telegram (docs/telegram.md) or run `/factory:init`". Fix the spec's `paused` fact too. |
| minor    | -         | `README.md:57`  | "add the `factory` label again": the workflow fires on `issues: labeled` (`.github/workflows/factory-job.yml:5-7`). The label is still on the issue, so it has to be removed first. | "remove the `factory` label and add it again". |
| minor    | -         | `README.md:55`  | "often a missing secret or permission" for `failed`: a missing Claude secret is stopped by the workflow's "Require Claude credentials" step before `run-issue` runs (`factory-job.yml:36-41`). Missing Telegram secrets lead to `paused`, not `failed`. `failed` comes from a Claude run that ended in error for another reason (`src/jobs/job.ts:146`). | "Read the end of the last `attempt-<n>.jsonl` (e.g. an expired token, an API error or the turn limit), fix the cause and re-run". |
| minor    | -         | `README.md:47`  | "The status sets the exit code" implies every exit `1` comes with a JSON status. A failing `gh api` call (fetching the issue or posting the comment, `scripts/factory.ts:191-196,226-228`) throws, and the process exits `1` with no JSON and no comment. In Actions, the credentials pre-check also exits `1`. | Add after the exit-2 sentence: "Exit `1` with nothing on stdout means the command itself failed (e.g. `gh` not logged in); read stderr." |
| minor    | -         | `README.md:54,59` | `refused_daily_cap` writes no run folder and no ledger entry (`src/jobs/job.ts:155-169`), so "each run writes `.factory/runs/<issue>-<timestamp>/`" is not true for it. "Tomorrow" is the UTC day (`job.ts:150`). | "Re-run after midnight UTC"; in Logs: "each started run writes …". |

## Acceptance criteria

- [ ] All five statuses in Step 2, each with meaning and what to do: not met. All five appear (`README.md:51-55`), but the `paused` meaning and action are wrong (major above).
- [x] Exit codes `0`, `5`, `1` mapped to statuses, matching `scripts/factory.ts`: met (`scripts/factory.ts:238`; `2` matches `:187-189`).
- [x] Log location documented: met. The run folder `<issue>-<timestamp>` (`src/jobs/job.ts:171`), `attempt-<n>.jsonl` (`:187`), `usage.jsonl` (`:197`), the ledger (`:125`) and the artifact `factory-run-<issue>` with 14-day retention (`.github/workflows/factory-job.yml:87-92`) all match. The JSON fields match `JobResult` (`job.ts:22-30`; `pullRequest` is left out when there is no PR).
- [x] `npm run check` passes: met locally (format, lint, typecheck, 199 tests, context budgets). On PR #125, CI "Quality gates" was still pending at review time; the audit, secret scan and title checks passed.
- [x] Only `README.md` and the job folder change, under ~300 lines: met (3 files, +64).

Owner flags: none (no new dependency, schema change or security exception).
