# Plan: Explain run-issue exit codes and job statuses in the README

Spec: `spec.md`

| #   | Task                                                                                                            | Files                                                | Verify                                                                  | Status |
| --- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------- | ------ |
| 1   | Add a "What a run reports" table (status · exit code · meaning · what to do) and log locations to README Step 2 | `README.md`, `.factory/jobs/104-run-issue-statuses/` | `npm run check`; grep each status and `.factory/runs/` in README Step 2 | in review |

Branch: `104-run-issue-statuses`. PR title: `docs: explain run-issue exit codes and job statuses`. Body: `Closes #104`.

## Order and dependencies

- Single task.

## Risks

- Docs drift from code: every value must be checked against `src/jobs/job.ts` and `scripts/factory.ts`.
- The Gardener's stale-path / dead-command checks scan the README: paths and commands written must exist (`npm run check` catches this).
