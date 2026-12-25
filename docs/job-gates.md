# Gates of a job

Two steps of every job are scripts, not judgment. Agents decide whether a change is good; the scripts decide whether it was checked. The code is in [src/jobs/gate.ts](../src/jobs/gate.ts).

## Before the review: `factory gate <job> <task> --dir <worktree>`

Runs the project's `format:check`, `lint`, `typecheck` and `test` scripts on the committed work (or `jobs.final_check` from the home's `activation.yml` when it has none of them) and writes `gate-<task>.md` to the job's folder. They run side by side, or one after the other when the machine is already busy.

- A failed check runs once more on its own, because a busy machine makes tests time out; the file says so when only that run passed.
- Red: the work goes back to the implementer with the output. No review is spent on it.
- Green: the reviewer gets the file and does not run the checks again.
- The file names changed check settings (CI, lint, test and TypeScript config, `package.json`) and changed or deleted tests, so that nobody gets green by weakening a check unseen.

Builds and end-to-end suites are left to CI.

## Before the merge: `factory merge <pr> --job <job> --task <task>`

Merges only when nothing is missing, else says what is (`--dry-run` only asks):

- open, no draft, no conflict
- every check on its latest commit finished and none failed, runs started by hand included. No CI at all counts as missing; only for a pull request into a job's own branch the green gate at the same commit is enough
- an approving review of exactly this change. Merging the base branch in keeps the review valid, any other change does not. Tasks of light depth need none. After the second review the Lead may confirm the last fixes instead (below)
- the owner's yes in the decision log, where `decisions.yml` asks for `merge_to_main`
- nothing that branch protection still blocks, also for an administrator, and not behind the base where protection asks for that
- not a headless job merging into the default branch

## At most two full reviews

The first two reviews find nearly all serious problems, so a third one is the exception. When no blocker is open after the second review and the design stays, the implementer fixes what is left, each with a test that fails without the fix. The Lead checks the fixes and writes `confirm-<task>.md` in the job's folder:

```markdown
Commit: `<sha of the branch head>`
Design: unchanged

| Finding                               | Fix    | Test                    |
| ------------------------------------- | ------ | ----------------------- |
| `src/a.ts:12`                         | <what> | `src/a.test.ts: <name>` |
| Criterion 2: <as the review names it> | <what> | `src/a.test.ts: <name>` |
```

`factory merge` takes it instead of a third review only when

- the task's newest review is of round 2 or later, and every open finding in it is a major or a minor. Only the status `fixed` closes one, not "fixed in part"
- the commit holds the change as it is now, and `Design: unchanged` is there. The script cannot see whether that is true: it is the Lead's word
- every open major has a row of its own that names each place of its location, every criterion not met has a `Criterion` row, and every row names its test in backticks

Whatever it cannot read for certain counts as a reason for another review. The code is in [src/jobs/confirm.ts](../src/jobs/confirm.ts).

## Typed by hand

Cloud sessions refuse `gh pr` and `gh issue`; `factory merge` works there, since it uses `gh api` only.

A hook refuses `gh pr merge` in Claude sessions with the plugin until every GitHub check of that pull request is green. It does not see merges on the GitHub website: there only the rule on the default branch counts ([docs/branch-protection.md](branch-protection.md)).
