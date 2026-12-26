# Limitations

The AI Factory is a proof of concept that works. This page says plainly what it cannot do yet and what is not proven. Why it works is in the [README](README.md), where it is going in [ROADMAP.md](ROADMAP.md).

## Scale

- **Parallel jobs are untested.** The factory has built one project at a time, with one job running at a time. A queue, a scheduler and container workers exist and are tested in CI, but have not yet run real jobs in parallel.
- **On a computer it stops with the computer.** Jobs started there run only while it is on. Cloud sessions work without it, but only with `/factory:run` and `/factory:start` (see Environment). The runner image and the SSH server backend are built and tested in CI, but neither has worked a real job yet: the owner does not use a server today ([#237](https://github.com/FarukValjevac/AI_Factory/issues/237), [#240](https://github.com/FarukValjevac/AI_Factory/issues/240) say how to run the tests).
- **Decisions are delegated by hand.** A project can hand kinds of decisions to the factory and several open cards arrive as one message ([docs/decision-policies.md](docs/decision-policies.md)), but nothing suggests what to delegate yet.

## Evidence

- **Two projects, one owner.** [sharexp](https://github.com/FarukValjevac/sharexp) (Next.js, Postgres) was built end to end; [TerLLM](https://github.com/FarukValjevac/TerLLM) (Python) existed before and got features and fixes. Other stacks and kinds of software are untested.
- **Nobody else has installed it yet, as far as I know.** The install steps of the README run on a clean Linux machine and a clean Mac in CI, up to reading a project's open issues. A first job on another person's computer has not been seen ([#493](https://github.com/FarukValjevac/AI_Factory/issues/493)).
- **Not repeated on the current version.** sharexp went from an empty repository through seven milestones with versions before 0.15, and jobs have run overnight, but with someone stepping in. A new project from the first question to a release, and a whole night without help, have not been shown since ([#479](https://github.com/FarukValjevac/AI_Factory/issues/479), [#478](https://github.com/FarukValjevac/AI_Factory/issues/478)).
- **Not compared with a single agent.** Nothing shows yet that the factory does better than one good agent on the same work. Numbers from real issues done both ways are being collected, but not on the same issues.
- **The reviewer still misses bugs.** On 6 real bugs that earlier reviews had missed, its improved instructions caught 3 and part of a fourth, with one run each. The rules were written after seeing these bugs, so expect less on new ones ([decision 0012](docs/decisions/0012-stricter-reviewer.md)).
- **Design rules are new.** Agents plan, build and review the design since 0.19. In a trial with 11 prepared changes the reviewer reached the same verdicts as before at about half the cost ([#503](https://github.com/FarukValjevac/AI_Factory/issues/503)). Those changes were easy, and that the code itself gets better is not measured.
- **The slimmer way of working is new.** Since 1.7.0 every issue is meant to get a fresh conversation and a task at most two full reviews. This rests on ten measured tasks, and whether quality holds is not measured yet.
- **Small evals.** The coding eval set has 28 small tasks on one sample codebase, and the capability sets (summaries, translation) a handful of cases each. Enough to catch regressions and compare models on cheap tasks, too few to show small improvements reliably.

## Environment

- **Guards are isolated only in containers.** Jobs started with `worker` run in a container with their guards read-only. A job started directly with `run-issue`, and the weekly Coach and Gardener, still run as the same user as their guards, so a script they write could change them.
- **Cloud sessions run jobs only in the session.** `/factory:run` has done whole jobs there, and `/factory:start` is meant to work the same way; headless jobs (`run-issue`), the Coach, the Gardener and the model review of `audit` do not, because `claude -p` is not signed in. Whole jobs from a message in the app to a merged, reviewed pull request have worked there ([docs/cloud-sessions.md](docs/cloud-sessions.md)); a job that needs an answer on Telegram has not been tried.
- **Previews are local.** `preview` runs a built app on the factory's own machine after the owner approves; there is no hosted backend yet, so a preview is reachable only from that machine and its network ([docs/previews.md](docs/previews.md)).
- **No dashboard yet.** Jobs, decisions and costs of every project are in one database (`db summary`), but there is no dashboard on top of it, and the files in each home remain what the jobs read.
- **Mostly Claude Code on a Claude subscription.** Jobs and every role run in Claude Code by default, so the plan's session and weekly limits cap how much work gets done. Other models take over only where they were measured (`delegate` for summaries and translations through OpenRouter), and OpenCode can run eval tasks but has not yet passed a coding task.

## The repository itself

- **The weekly Coach and Gardener run only on the owner's machine.** After `factory schedule install` they start in the background when the factory is used and the last run is a week old (first run on 2026-12-21). Their GitHub workflow schedules stay off, so they never use the maintainer's plan from CI unasked.
