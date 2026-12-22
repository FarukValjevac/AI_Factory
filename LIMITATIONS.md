# Limitations

What the AI Factory cannot do yet, stated plainly. Each limit links the issue or story that works on it. Where it is going is in [ROADMAP.md](ROADMAP.md).

## Scale

- **Parallel jobs are untested.** The factory has built one project at a time, with one job running at a time. A queue, a scheduler and container workers exist but have not yet run real jobs in parallel. Work: [#236](https://github.com/FarukValjevac/AI_Factory/issues/236).
- **One machine.** Everything runs on one machine, usually the developer's own computer, and nothing runs while the laptop is off. The runner image builds in CI but has not yet worked a real job. Work: a real run in the image [#237](https://github.com/FarukValjevac/AI_Factory/issues/237), SSH server backend [#240](https://github.com/FarukValjevac/AI_Factory/issues/240).
- **Final acceptance and the merge to main are manual.** After a job, an operator session checks the result on a fresh copy and merges the final pull request. Work: [#254](https://github.com/FarukValjevac/AI_Factory/issues/254), and jobs ticking their acceptance criteria [#208](https://github.com/FarukValjevac/AI_Factory/issues/208).
- **The owner is the decision bottleneck.** Each decision the policy gives to the owner is a separate Telegram card, and the job waits for the answer. With many products this does not scale without decision policies and batching. Work: [#253](https://github.com/FarukValjevac/AI_Factory/issues/253).

## Evidence

- **One project, one stack.** The proof is one app, [sharexp](https://github.com/FarukValjevac/sharexp), built with Next.js and Postgres. Other stacks, languages and kinds of software are untested. Work: the v1 acceptance run [#51](https://github.com/FarukValjevac/AI_Factory/issues/51).
- **Small, easy evals.** The eval set has 28 small tasks on one sample codebase: 20 original ones, all passing in the baseline, and 8 harder ones. That is too few and too easy to show reliably whether a change helps. Work: harder tasks [#113](https://github.com/FarukValjevac/AI_Factory/issues/113), evals per capability [#224](https://github.com/FarukValjevac/AI_Factory/issues/224).

## Environment

- **Guards are isolated only in containers.** Jobs started with `worker` run in a container with their guards read-only. A job started directly with `run-issue`, and the weekly Coach and Gardener, still run as the same user as their guards, so a script they write could change them.
- **Previews are local.** `preview` runs a built app on the factory's own machine after the owner approves; there is no hosted backend yet, so a preview is reachable only from that machine and its network ([docs/previews.md](docs/previews.md)).
- **No dashboard yet.** Jobs, decisions and costs of every project are in one database (`db summary`), but there is no dashboard on top of it, and the files in each home remain what the jobs read.
- **Tied to Claude Code and a Claude subscription.** The orchestrator and every role run in Claude Code, on the owner's subscription, so the plan's session and weekly usage limits cap how much work gets done. Other models are not wired in yet. Work: gateway [#209](https://github.com/FarukValjevac/AI_Factory/issues/209), routing [#214](https://github.com/FarukValjevac/AI_Factory/issues/214), swappable orchestrator [#232](https://github.com/FarukValjevac/AI_Factory/issues/232).

## The repository itself

- **The weekly Coach and Gardener are off.** The Agent Coach (fixes from failures) and the Context Gardener (trims stale context) have their code and workflows, but their schedules are off so they do not use the maintainer's plan unasked, and no scheduled run has been observed. Run them from the terminal (`coach`, `garden`). Work: [#48](https://github.com/FarukValjevac/AI_Factory/issues/48), part of [#46](https://github.com/FarukValjevac/AI_Factory/issues/46).
