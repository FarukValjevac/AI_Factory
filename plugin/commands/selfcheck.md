---
description: Check that this project's tests catch real bugs, by planting known bugs in a throwaway copy. Changes no code.
allowed-tools: Bash(node *), Read, Grep, Glob, Write, AskUserQuestion
---

!`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" init`

The bugs to plant are in `selfcheck.yml` in the `home` folder from the JSON above, never in the project. If that file does not exist, read the project's most important logic (money, permissions, data that is saved) and write it with 5 bugs a user would notice:

```yaml
check: npm run -s test # the project's own test command; must pass on the committed code
link: [node_modules] # installed dependencies, linked instead of copied; [] when there are none
defects:
  - id: settle-flip
    file: src/lib/settle.ts # inside the project
    find: "balance > 0" # exact text, exactly once in the file
    replace: "balance >= 0" # changes what the code does
    why: a member with a zero balance is asked to pay
```

Then run this in the background; it runs the tests once per bug:

`node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs" selfcheck`

Change nothing in the project. Tell the owner in plain words how many planted bugs the tests caught, and for each one in `escaped` what a user would notice if it shipped. Look at each escaped bug first: one that does not change the behaviour is a bad example, not a missing test, so say so. Exit 8 means bugs escaped; exit 2 means the tests already fail without a planted bug or a bug could not be planted: show that message. For missing tests, suggest `/factory:start add tests for <what escaped>`.
