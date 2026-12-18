# Golden example: review

```markdown
# Review: task 1

## Verdict

changes-requested

## Findings

| Severity | Category | Location                         | Finding                                                                                              | Suggested fix                                                            |
| -------- | -------- | -------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| blocker  | skill    | `src/invoices/export.ts:31`      | `org` comes from the query string, so any user can export another org's invoices. Spec requires 403. | Take the org from the session; ignore the query param. Add the 403 test. |
| major    | skill    | `src/invoices/export.ts:48`      | Builds the whole CSV in memory; 10k rows criterion is untested.                                      | Stream rows; add the 10k performance test.                               |
| minor    | -        | `src/invoices/export.test.ts:12` | Test name `works` says nothing.                                                                      | Rename to the behaviour, e.g. `returns the columns in the agreed order`. |

## Acceptance criteria

- [x] Columns in order: met (`export.test.ts:5`)
- [x] Same filters as list: met (`export.test.ts:11`)
- [x] Amount format: met (`export.test.ts:18`)
- [ ] Under 5 s for 10k: not met (no test)
- [ ] 403 for other orgs: not met (blocker above)
```

## Why this is good

- Verdict follows from evidence: two criteria are unmet, so it cannot be `approve`.
- Every finding has a location, the reason it matters (tied to the spec) and a concrete fix.
- Category (here: skill, the security and testing know-how) tells the Agent Coach where the fix belongs.
- Severity separates "unsafe" from "style", so the author fixes the right things first.
- No rewrites, no unrelated refactoring wishes.
