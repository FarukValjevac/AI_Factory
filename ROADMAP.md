# Roadmap

The AI Factory is a proof of concept that works. This page says where it is going and in what order. Why it works is in the [README](README.md), what it can do today in [docs/features.md](docs/features.md); what it cannot do yet is in [LIMITATIONS.md](LIMITATIONS.md).

## Vision

Many products built in parallel by many agents, steered through one entry orchestrator. Each task goes to the model that does it best: coding, reviewing, planning, images, voice, summaries, translations. The models are those of the coding agent the owner already pays for, plus free ones where nothing private is involved, and later include large open-weight models on servers of my own, once measurements show that owning them pays off.

This is a direction, not a fixed target. A number such as 100 products with 50 agents is a useful picture of the scale the design has to allow, not a promise or a deadline.

## Principles

- **One orchestrator.** There is always exactly one entry point that receives the request and owns the result. Today it is Claude Code; it does not have to stay Claude Code.
- **Every model serves what it does best.** A coding model codes, a vision model looks at screenshots, a small fast model summarises. No model is used for a task another model does better or cheaper.
- **Paid or free per task.** The owner can switch a capability, a project or a single task between paid and free models, with budgets and a free-only switch. Free models that log or train on inputs never receive code, secrets or project data.
- **Measured, not guessed.** A model is routed to a capability because it passed that capability's eval set, not because of its reputation. Scorecards are kept per model and capability.
- **Token-efficient.** Stable instructions first so the cache carries them, small tasks with only the context they need, helpers stopped when their task ends, and the cheapest model that passes the evals.
- **Model-neutral and server-ready.** Models are a config change, not a code change. Jobs run in containers, so moving them from a laptop to a server changes where they run, not how.

## Stages

Each stage is a user story with its own issues. All of them are done (December 2026): the table says what each delivered. What is still missing is in [LIMITATIONS.md](LIMITATIONS.md).

| Stage                     | Story                                                                | What it delivers                                                                                                                                                                                               |
| ------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gateway and registry      | [#209](https://github.com/FarukValjevac/AI_Factory/issues/209) US-11 | One model-neutral client for OpenRouter, a fake provider so tests and simulations cost nothing, and a registry of models with capabilities, price, context size and privacy class                              |
| Routing                   | [#214](https://github.com/FarukValjevac/AI_Factory/issues/214) US-12 | A capability catalogue, `routing.yml` with an ordered model list per capability and overrides, fallback on errors and rate limits, budgets, a free-only switch and privacy classes                             |
| Delegation                | [#220](https://github.com/FarukValjevac/AI_Factory/issues/220) US-13 | `factory delegate <capability>`: the orchestrator hands a task to the routed model and gets the result back; first uses measured against Claude before they replace it                                         |
| Evals per capability      | [#224](https://github.com/FarukValjevac/AI_Factory/issues/224) US-14 | Eval sets for capabilities beyond coding (summaries, translations first) and scorecards per model that feed the registry                                                                                       |
| Multimedia                | [#228](https://github.com/FarukValjevac/AI_Factory/issues/228) US-15 | Image understanding, image generation and voice messages as tools                                                                                                                                              |
| Swappable orchestrator    | [#232](https://github.com/FarukValjevac/AI_Factory/issues/232) US-16 | The factory's rules written as its own contract, open agent runtimes compared, one eval task run with another orchestrator                                                                                     |
| Runner, queue and workers | [#236](https://github.com/FarukValjevac/AI_Factory/issues/236) US-17 | A job runner image, a queue and scheduler, worker backends and state in a database. Step by step: local Docker, then a small rented server so jobs run while the laptop is off, then workers started on demand |
| Self-hosting benchmark    | [#242](https://github.com/FarukValjevac/AI_Factory/issues/242) US-18 | Optional: people with their own GPU run open models through a local server and measure them against the APIs ([plan](docs/self-hosting-benchmark.md)). Nobody needs a GPU, and none is rented for the owner    |
| Open-source launch        | [#245](https://github.com/FarukValjevac/AI_Factory/issues/245) US-19 | Public repository under MIT, honest docs, contribution guide, Discussions and CI                                                                                                                               |

## Since version 1.0

Versions 1.1 to 1.9 (December 2026) added no new stage. They made the factory work in more places, wait less for the owner and cost less:

- **Works in the cloud.** `/factory:run` does whole jobs in a Claude cloud session, also started from a phone while the computer is off, and a project can move between the cloud and a computer ([docs/cloud-sessions.md](docs/cloud-sessions.md)).
- **Asks less.** The owner can set kickoff answers once for all projects, among them which decisions still need a yes. Telegram can be switched off and on; without it the questions come in the session.
- **Goes on by itself.** A headless job (`run-issue` or from the queue) stopped by a usage limit continues after the reset.
- **Notices its own problems.** The factory notes what holds it up in a project and can turn what repeats into an issue here, without anything of the project in it.
- **A stricter reviewer.** Tested on bugs that had really got through ([#500](https://github.com/FarukValjevac/AI_Factory/issues/500)), it now catches some of them and names every place of a repeated mistake ([#502](https://github.com/FarukValjevac/AI_Factory/issues/502)).
- **Slimmer.** Each issue is meant to get a fresh conversation and a task at most two full reviews. An owner's own rule can send only risky work to the factory. Why: [what I learned](README.md#what-i-learned-every-extra-check-has-to-earn-its-cost).

## Next

- **Check that slimmer is not worse.** Compare time, tokens and problems found late over the next issues. Only then decide whether to go further, with fewer roles and unused parts switched off. If quality drops, the routine third review comes back.
- **Compare it with a single agent.** Risky work goes through the factory, smaller changes through one agent with tests, a review and green checks. Then compare time, tokens and problems found late.
- **Someone else installs it** and gets to a first pull request ([#493](https://github.com/FarukValjevac/AI_Factory/issues/493)).
- **Later candidates**, from LIMITATIONS.md: real jobs in parallel in containers, a project on another stack, hosted previews, a dashboard on the state database, and suggesting which decisions to delegate.

## Where help is wanted

- **Measure models per capability on your own key.** Run an eval set against a model you have access to and submit the scorecard. This is the evidence routing needs, and it costs the project nothing.
- **Eval tasks.** New tasks with machine-checkable pass conditions, for coding and for other capabilities.
- **Registry entries.** Models with their capabilities, price, context size and privacy class, each with a source.
- **Adapters.** Other agent runtimes for the orchestrator contract, and runner backends (cloud workers; the SSH backend waits for its first real server).
- **Trying it on your own projects.** Run the factory on a project of yours and report what broke, with the logs.
- **Docs.** Clearer steps, missing explanations, wrong commands.
- **Ideas.** Discussions are open for brainstorming about scale, routing, self-hosting and the owner's role.

Issues open to contributors carry the label `contributions welcome`; the small ones also `good first issue`. How to take one: [CONTRIBUTING.md](CONTRIBUTING.md).
