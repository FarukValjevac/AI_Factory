# Failure triage: <failure id>

One record per failure: a failed eval task, a red CI run, a blocker in a review, or an owner override.
The Reviewer names the category of each blocker; the Agent Coach fills in the whole record and fixes it.

## Categories

| Category  | Symptom                                                                        | Ask                                             | Fix type, cheapest first                                                      |
| --------- | ------------------------------------------------------------------------------ | ----------------------------------------------- | ----------------------------------------------------------------------------- |
| knowledge | The agent did not know a fact about the repo, tool or owner                    | Was the fact written down where it looked?      | hook or CI check > code > AGENTS.md line or knowledge base (`lessons.md`)     |
| skill     | It knew what to do but did it badly: wrong steps, weak tests, poor format      | Is there a skill or golden example for it?      | skill fix > new or better golden example                                      |
| overload  | It knew and could, but missed it in a long context or a too-big task           | Was the rule buried or the task too large?      | trim context (Gardener) > smaller tasks > split the role or add a gate        |
| judgment  | It had the facts and the steps and still chose wrong (scope, risk, trade-offs) | Would a stronger model or a second look fix it? | Reviewer check > higher effort or model level (`activation.yml`) > owner card |

## Examples

- knowledge: a PR was opened on a red local check because `cmd | tail` hid the failing exit code. Fix: the merge script refuses red CI; AGENTS.md Pitfalls.
- skill: a test passed without the change it was meant to prove. Fix: a "fails before, passes after" step in the testing skill and in `golden-examples/test.md`.
- overload: an implementer handed a 900-line task skipped one acceptance criterion it had read. Fix: the Lead's plan caps tasks at about 300 lines.
- judgment: criteria were ticked "all" at merge although one was not met. Fix: the Reviewer checks each criterion with evidence.

## Record

- Source: eval `<run>/<task>` · CI run `<url>` · review `.factory/jobs/<job>/review-<n>.md` · override `docs/decisions/<file>`
- Symptom: <what went wrong, observed, one or two lines>
- Evidence: <failed check, log line or diff excerpt>
- Category: knowledge | skill | overload | judgment, because <reason>
- Fix type: hook or CI | code | skill | golden example | trim context | split role or gate | effort or model | owner decision
- Change: <files to change; one in, one out for context>
- Proof: <the eval task, test or gate that fails before the fix and passes after>
- Lesson: <row in `factory/lessons.md`, new or updated>
