---
name: testing-strategy
description: How the factory writes tests. Use when writing or changing tests, when implementing any acceptance criterion, or when reviewing whether a change is tested enough.
---

# Testing strategy

Tests are the factory's evidence. A change without a test that would fail without it is unproven.

## Write tests from the spec, not from the code

1. Take each acceptance criterion in `spec.md`.
2. Write at least one test that checks it from the outside (public function, HTTP endpoint, CLI output).
3. Run it and watch it fail for the right reason. Then write the code.

## What to test

| Change                            | Test                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------- |
| Pure logic                        | Unit test with edge cases: empty, one, many, invalid, boundary                              |
| Config or input parsing           | Schema test: one valid case, one test per rule that must reject                             |
| I/O (files, HTTP, git, processes) | Integration test against a temp dir, local server or temp repo; no network to third parties |
| Bug fix                           | A regression test that reproduces the bug first                                             |
| Refactor                          | Existing tests unchanged and green; add tests first if coverage is missing                  |

## Rules

- Name tests after behaviour: `rejects a job that names an unknown role`, not `test2`.
- One behaviour per test; arrange, act, assert.
- No sleeps or real clocks: inject time and randomness.
- Mock only what you do not own (third-party APIs). Prefer fakes over deep mocks.
- Tests must be deterministic and run offline. A flaky test is a bug.
- Never weaken, skip or delete a test to make a change pass. If a test is wrong, say why in the PR.

## Example

```ts
it("flags a role with too many must-dos", async () => {
  const root = repo({ ".claude/agents/x.md": "## Must\n- a\n- b\n- c\n" });
  const { violations } = await checkBudgets(root, config);
  expect(violations).toMatchObject([{ kind: "must_dos", actual: 3 }]);
});
```

Arrange a temp repo, act once, assert on the observable result.
