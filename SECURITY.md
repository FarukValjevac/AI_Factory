# Security policy

## Reporting a vulnerability

Report it privately: open the repository's **Security** tab and choose **Report a vulnerability**
([direct link](https://github.com/FarukValjevac/AI_Factory/security/advisories/new)). Please do not open a public
issue for it.

Include what you found, the version (`version` in `package.json`), and the steps or the file that triggers it. You
will get a first answer within a week. Once a fix is merged, the advisory is published with credit to you, unless you
prefer otherwise.

## What counts

The AI Factory runs AI agents that read and write code, run commands, open pull requests and can send messages to the
owner's Telegram. Its guards (hooks, the command allowlist for headless jobs, the decision policy) decide what an agent
may do without asking. Problems in those areas count, for example:

- a way for a job to run a command, merge into the default branch, delete data, install a package or deploy without
  the approval that the project's decision policy asks for;
- a way for a job to change its own guards: hooks, settings, the factory CLI or the policy in its factory home;
- reading or writing files outside the project, its worktrees and its factory home, or reading `.env` and key files;
- secrets, tokens, Telegram ids or factory notes ending up in a project, a commit, a pull request, an issue or a log
  that leaves the machine;
- a Telegram message from anyone other than the configured owner being accepted as an answer or a prompt;
- a vulnerable dependency that the factory actually calls.

A wrong result from a model, a failed job or a poor review is not a vulnerability. Use the
[bug report](https://github.com/FarukValjevac/AI_Factory/issues/new?template=bug.yml) for it.

## Supported versions

Fixes go into `main` and the next plugin version. Older versions get no separate fixes; update to the latest one.
