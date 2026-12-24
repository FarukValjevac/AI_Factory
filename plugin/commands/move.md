---
description: Move this project's settings and notes to another place (cloud session or computer), or take them over here. E.g. /factory:move out, /factory:move in app.tgz
argument-hint: out | in <file>
---

The owner asked: $ARGUMENTS

A project is worked on in one place at a time. Below, `<cli>` is `node "${CLAUDE_PLUGIN_ROOT}/factory/bin/factory.mjs"`, run from the project.

**out** (the project goes on somewhere else):

1. Check that no job or helper of the project is still running here and that every branch with work is pushed; push what is not. Stop and say so if that is not possible.
2. Run `<cli> move-out <file.tgz>` with an absolute path outside the repository: the project's shared files folder in a cloud session, `~/Downloads` on a computer. Name it after the project, date and time, such as `app-2030-01-31-1405.tgz`: an older file must not be mistaken for it.
3. Hand the file to the owner. Where you can write to the other place's disk with their permission, copy it there instead. Tell them to run `/factory:move in <file>` there, in the same repository. The file holds the project's notes: never commit it, never attach it to an issue or pull request.

**in** (the project goes on here):

1. Run `<cli> move-in <file.tgz>`.
2. If it says the home here is in use, show the owner what is only here (`jobs/`, `decision-log/`, `decisions.yml`) and ask before running it again with `--replace`. If it says the file is not newer, look for the file of the last move-out; `--replace` is right only when the other place never took the project over.
3. Fetch from GitHub, then say that the project works here now, and where the replaced copy is (`kept`), if there was one.

If the owner named neither, ask which one they want.
