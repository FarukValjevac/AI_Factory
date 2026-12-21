# Limitations

What the AI Factory cannot do yet, stated plainly. Each limit links the issue or story that works on it. Where it is going is in [ROADMAP.md](ROADMAP.md).

## Scale

- **One project and one job at a time.** The factory has built one project at a time, with one job running at a time. Several jobs in parallel on different projects are not tested. Work: queue and scheduler [#238](https://github.com/FarukValjevac/AI_Factory/issues/238), part of [#236](https://github.com/FarukValjevac/AI_Factory/issues/236).
- **One machine.** Everything runs on one machine, usually the developer's own computer. Parallel implementers, their test databases and browser tests compete for its memory, and nothing runs while the laptop is off. Work: job runner image and worker backends [#237](https://github.com/FarukValjevac/AI_Factory/issues/237), [#239](https://github.com/FarukValjevac/AI_Factory/issues/239), [#240](https://github.com/FarukValjevac/AI_Factory/issues/240).
- **No queue or scheduler.** Jobs are started by hand (`run-issue <n>`); there are no priorities and no fair share across products. Work: [#238](https://github.com/FarukValjevac/AI_Factory/issues/238).
- **Final acceptance and the merge to main are manual.** After a job, an operator session checks the result on a fresh copy and merges the final pull request. Work: [#254](https://github.com/FarukValjevac/AI_Factory/issues/254), and jobs ticking their acceptance criteria [#208](https://github.com/FarukValjevac/AI_Factory/issues/208).
- **The owner is the decision bottleneck.** Each decision the policy gives to the owner is a separate Telegram card, and the job waits for the answer. With many products this does not scale without decision policies and batching. Work: [#253](https://github.com/FarukValjevac/AI_Factory/issues/253).

## Evidence

- **One project, one stack.** The proof is one app, [sharexp](https://github.com/FarukValjevac/sharexp), built with Next.js and Postgres. Other stacks, languages and kinds of software are untested. Work: the v1 acceptance run [#51](https://github.com/FarukValjevac/AI_Factory/issues/51).
- **Small, easy evals.** The eval set has 28 small tasks on one sample codebase: 20 original ones, all passing in the baseline, and 8 harder ones. That is too few and too easy to show reliably whether a change helps. Work: harder tasks [#113](https://github.com/FarukValjevac/AI_Factory/issues/113), evals per capability [#224](https://github.com/FarukValjevac/AI_Factory/issues/224).

## Environment

- **Guards are not isolated yet.** A headless job runs as the same user as its guards, so a script the job writes could change or bypass them. Jobs should run in a container or as a separate user with the guards read-only. Work: [#259](https://github.com/FarukValjevac/AI_Factory/issues/259).
- **Local only, no deployment.** Built apps run and are tested locally; nothing is deployed. Work: [#255](https://github.com/FarukValjevac/AI_Factory/issues/255).
- **State in local files.** Each project's jobs, decisions and costs live in files in its factory home on one machine. There is no shared database and no dashboard across projects; `factory projects` is the closest. Work: state in a database [#241](https://github.com/FarukValjevac/AI_Factory/issues/241).
- **Tied to Claude Code and a Claude subscription.** The orchestrator and every role run in Claude Code, on the owner's subscription, so the plan's session and weekly usage limits cap how much work gets done. Other models are not wired in yet. Work: gateway [#209](https://github.com/FarukValjevac/AI_Factory/issues/209), routing [#214](https://github.com/FarukValjevac/AI_Factory/issues/214), swappable orchestrator [#232](https://github.com/FarukValjevac/AI_Factory/issues/232).

## The repository itself

- **CI is paused until about 2026-12-31.** GitHub Actions starts no jobs for this account until its limit resets, so the workflows' automatic triggers are commented out and the checks run locally (`npm run check`, the gate). Work: [#310](https://github.com/FarukValjevac/AI_Factory/issues/310).
- **The weekly Coach and Gardener are off.** The Agent Coach (fixes from failures) and the Context Gardener (trims stale context) have their code and workflows, but their schedules are off so they do not use the maintainer's plan unasked, and no scheduled run has been observed. Run them from the terminal (`coach`, `garden`). Work: [#48](https://github.com/FarukValjevac/AI_Factory/issues/48), part of [#46](https://github.com/FarukValjevac/AI_Factory/issues/46).
