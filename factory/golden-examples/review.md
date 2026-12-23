# Golden example: review

```markdown
# Review: task 1

Round: 1 · Diff: `git diff main...42-export` · Commit: `4f1c2ab`

## Verdict

changes-requested

## Findings

| Severity | Category | Location                    | Finding                                                                                              | Suggested fix                                    | Status |
| -------- | -------- | --------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------ |
| blocker  | skill    | `src/invoices/export.ts:31` | `org` comes from the query string, so any user can export another org's invoices. Spec requires 403. | Take the org from the session; add the 403 test. | open   |
| major    | judgment | `src/invoices/export.ts:12` | Formats amounts itself; `formatCents` in `src/money.ts` does it. The two will drift apart.           | Use `formatCents`.                               | open   |
| major    | skill    | `src/invoices/export.ts:48` | Builds the whole CSV in memory; the 10k rows criterion is untested.                                  | Stream rows; add the 10k performance test.       | open   |

## Criteria not met

- Under 5 s for 10k: no test
- 403 for other orgs: blocker above
```

## Why this is good

- Verdict follows from evidence: two criteria are unmet, so it cannot be `approve`.
- Every finding has a location, the reason it matters (tied to the spec) and a concrete fix.
- Category (here: skill, the security and testing know-how) tells the Agent Coach where the fix belongs.
- Severity separates "unsafe" and "hard to change later" from "style", so the author fixes the right things first.
- Findings only: nothing about what is fine, no unrelated refactoring wishes.
