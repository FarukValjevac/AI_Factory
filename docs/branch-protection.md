# Branch protection for `main`

Branch protection and rulesets on a **private** repository need GitHub Pro (or Team). The repo is on the free plan, so the API returns 403 and protection is **not enabled yet**.

## Until then, the same rules are enforced by

- **Local hooks** (`.claude/settings.json`): agents cannot commit or push on `main`.
- **The merge flow** (`github-story-to-merge`): squash-merges only when every check is green.
- **The guardrail check** below fails PRs without a prefix or a linked issue.

## Enable it after upgrading

Settings → Branches → Add rule for `main`, or run:

```sh
gh api -X PUT repos/FarukValjevac/AI_Factory/branches/main/protection --input - <<'JSON'
{
  "required_status_checks": {
    "strict": true,
    "contexts": ["Quality gates", "Secret scan", "Dependency audit", "title-and-issue"]
  },
  "enforce_admins": false,
  "required_pull_request_reviews": null,
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON
```

## Required checks

| Check              | Workflow           | Fails when                                                                |
| ------------------ | ------------------ | ------------------------------------------------------------------------- |
| `Quality gates`    | `ci.yml`           | Format, lint, typecheck or tests fail; on a release, also a clean install |
| `Secret scan`      | `security.yml`     | Gitleaks finds a secret anywhere in history                               |
| `Dependency audit` | `security.yml`     | A high or critical vulnerability is installed                             |
| `title-and-issue`  | `pr-guardrail.yml` | PR title has no `feat:`/`fix:`/… prefix, or the body has no `Closes #n`   |

## The Mac check runs before each release

GitHub often has no free Mac, so pull requests run only `Clean Linux`. The release pull request runs `Clean Linux` and `Clean Mac`: its `Quality gates` status turns green only when the gates and both installs passed on its newest commit, and the rule on `main` refuses the merge without it. If the Mac check was cancelled for lack of a Mac, re-run the failed jobs of that CI run.
