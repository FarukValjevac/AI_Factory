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
- an approving review of exactly this change. Merging the base branch in keeps the review valid, any other change does not. Tasks of light depth need none
- the owner's yes in the decision log, where `decisions.yml` asks for `merge_to_main`
- nothing that branch protection still blocks, also for an administrator, and not behind the base where protection asks for that
- not a headless job merging into the default branch

## Typed by hand

Cloud sessions refuse `gh pr` and `gh issue`; `factory merge` works there, since it uses `gh api` only.

A hook refuses `gh pr merge` in Claude sessions with the plugin until every GitHub check of that pull request is green. It does not see merges on the GitHub website: for that you need branch protection ([docs/branch-protection.md](branch-protection.md)).
