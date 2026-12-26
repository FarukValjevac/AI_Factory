# Protection of `main`

The repository is public, so GitHub's rules work on the free plan. Since 2026-12-24 a ruleset named `main` is active:

- changes reach `main` only through a pull request, merged as a squash
- `Quality gates` must be green
- no force push, and `main` cannot be deleted

No approving review is required on GitHub: GitHub does not let the author approve their own pull request. An agent reviews the change instead, except for light tasks ([check-depth.md](check-depth.md)) and the release pull request. To see the active rules:

```sh
gh api repos/FarukValjevac/AI_Factory/rules/branches/main
```

## The review is posted on the pull request

When a new pull request was reviewed, the real review is posted there before the merge, as a pull request review of type "comment":

- It is short and clear: what was found and fixed, or that nothing was found.
- It never says or suggests that the maintainer reviewed the code personally.
- It is written for readers of the pull request: no local paths, no private notes.
- A review that did not happen is never posted: without one, nothing is posted.

```sh
gh api repos/FarukValjevac/AI_Factory/pulls/<n>/reviews -f event=COMMENT -F body=@<file>
```

Nothing enforces this: neither GitHub nor `factory merge` checks that the review was posted. It counts for this repository only; in the projects it builds, the factory keeps its reviews in its own notes unless the project's owner asks for more.

## What the rule does not cover

Of the checks, GitHub requires only `Quality gates`. For the other checks these stand in:

- **The merge flow** (`factory merge`, `github-story-to-merge`) merges only when every check is green, and a hook refuses `gh pr merge` until then.
- **Local hooks** (`.claude/settings.json`) stop agents before they commit or push on `main`.

A merge on the GitHub website passes neither. To make another check required, add it under Settings → Rules → `main`. For the release pull request it must then report a commit status of its own, as `Quality gates` does.

## The checks

The main ones on every pull request. `Agent and skill gate` (`factory-gate.yml`) runs too, and `Clean Linux` (`install.yml`) when the README, the plugin or the bundle changes.

| Check              | Workflow           | Fails when                                                                |
| ------------------ | ------------------ | ------------------------------------------------------------------------- |
| `Quality gates`    | `ci.yml`           | Format, lint, typecheck or tests fail; on a release, also a clean install |
| `Secret scan`      | `security.yml`     | Gitleaks finds a secret anywhere in history                               |
| `Dependency audit` | `security.yml`     | A high or critical vulnerability is installed                             |
| `title-and-issue`  | `pr-guardrail.yml` | PR title has no `feat:`/`fix:`/… prefix, or the body has no `Closes #n`   |

## The Mac check runs before each release

GitHub often has no free Mac, so pull requests run only `Clean Linux`. The release pull request runs `Clean Linux` and `Clean Mac`: its `Quality gates` status turns green only when the gates and both installs passed on its newest commit, and the rule on `main` refuses the merge without it. If the Mac check was cancelled for lack of a Mac, re-run the failed jobs of that CI run.
