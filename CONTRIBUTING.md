# Contributing

Contributions are welcome. The AI Factory is a proof of concept that works: a team of AI agents that turns a request into a tested, reviewed pull request. The [README](README.md) explains why it is built this way. It works on one job at a time, on a computer or in a Claude cloud session; the goal is many products in parallel, each task on the model that does it best. [ROADMAP.md](ROADMAP.md) says where it is going and [LIMITATIONS.md](LIMITATIONS.md) what does not work yet.

Most contributions fall into a few groups:

- **Model measurements:** run an eval set against a model on your own key and submit the scorecard.
- **Eval tasks:** new tasks with machine-checkable pass conditions, for coding and for other capabilities.
- **Registry entries:** models with their capabilities, price, context size and privacy class, each with a source.
- **Adapters:** other agent runtimes behind the orchestrator contract, and runner backends.
- **Field reports:** run the factory on a project of yours and report what broke, with the logs.
- **Docs and bug fixes.**

Setup should never be the hard part. Development needs no API key, no Telegram bot and no database.

## Picking an issue

Every issue open to contributors, first-time or returning, is labelled
[`contributions welcome`](https://github.com/FarukValjevac/AI_Factory/labels/contributions%20welcome). The small, easy ones also carry [`good first issue`](https://github.com/FarukValjevac/AI_Factory/labels/good%20first%20issue), a good place to start. To take an issue, comment that you take it and start working; you do not need to wait for permission. An issue someone has taken in a comment is theirs, so pick one nobody has claimed. If you stop working on an issue, say so in a comment and it becomes free again. Take an issue only when you can finish it soon: open a pull request within 48 hours of your comment. Without one, the issue becomes free again.

Each issue also has an area label, so you can find the part you know best:

| Label                | What it covers                                                                        |
| -------------------- | ------------------------------------------------------------------------------------- |
| `area: models`       | The model gateway, the registry, multimedia models, self-hosting benchmarks           |
| `area: routing`      | Which model gets which task: capabilities, `routing.yml`, fallbacks, budgets, privacy |
| `area: evals`        | Eval sets, the eval runner, scorecards                                                |
| `area: orchestrator` | The entry orchestrator, delegation, the roles and their contract                      |
| `area: runner`       | Running jobs: containers, the queue, worker backends, state                           |
| `area: telegram`     | Decision cards, the hub, the watchdog                                                 |
| `area: docs`         | README, guides, this file                                                             |

Issues labelled `User Story` group the issues of one stage on the roadmap; work on their sub-issues, not on the story itself.

## Development loop

You need [Node.js](https://nodejs.org) 22.13 or newer.

```sh
git clone https://github.com/FarukValjevac/AI_Factory
cd AI_Factory
npm ci
npm run check   # format, lint, typecheck, tests, context budgets: all gates in one command
```

`npm run format` fixes formatting. Tests run offline, in a few seconds, and need no API key or Telegram bot. Changed `scripts/` or `src/`? Run `npm run build:bin` too: `factory/bin/factory.mjs` is generated from them and must be committed with the change.

If you work with a coding agent, point it to [AGENTS.md](AGENTS.md): the commands, layout and checks it must pass.

### What you do not need

- **No API key for development.** Only evals and real jobs call a model. Code that calls models through the gateway (`src/models/`) runs on the fake provider with `FACTORY_MODEL_PROVIDER=fake`: instant, deterministic, free. Its answers come from rules in a YAML file named by `FACTORY_FAKE_MODEL_RULES` (`- match: <regex on the last user message>`, `reply: <text>`, optional `model: <id>`); without a matching rule it answers `fake answer from <model>: <prompt>`. Unit tests use `fakeProvider()` from `src/models/fake.ts` directly.
- **No Telegram.** Without it, an interactive session asks its questions in the terminal.
- **No database.** Configuration is YAML in `factory/`; a project's notes, runs and decisions are files in its factory home.

## Evals cost tokens

Evals run real agents on real tasks, so every run uses model tokens. The project does not pay for contributors' runs and CI never runs them:

- Run evals on your own key or subscription: `npm run eval -- run <prefix> --name <run>`, then `npm run eval -- score <run> --against baseline-v1`. Start with a prefix (`b0`, `h0`) rather than all tasks.
- Attach the scorecard (`evals/results/<run>/scorecard.md`) to the pull request or the issue, with the model and settings you used.
- The maintainer runs a final check before an eval result changes routing or the baseline.

### Measuring a model on a capability

Capability evals (summaries, translation, ...; [evals/capabilities/](evals/capabilities/README.md)) are single prompts graded by code, so they cost cents, not dollars. To measure a model and submit the result:

1. Put your OpenRouter key in `~/.config/ai-factory/.env` as `FACTORY_OPENROUTER_API_KEY=...` (never in the repository).
2. Run the set with `--record`; `--max-usd` caps the spend (default 0.3):
   ```sh
   npm run eval -- capability translation --models <vendor>/<model>[,<vendor>/<model>] --record
   ```
3. It writes `evals/results/capabilities/<capability>-<date>/` (`scorecard.md`: passed cases, score, cost, cost per case and average latency per model; `results.json`: each case's answer and why it failed) and sets each model's `evals.<capability>` in `factory/models.yml` to `{ score, date, run }`. A model that hit a failed call (rate limit, outage) or did not finish before the cap gets no score.
4. Open a pull request with the scorecard folder and the `factory/models.yml` change, and name the settings you changed, if any. A model that is not in the registry yet needs its entry first, with its sources (the header of `factory/models.yml` lists the fields).

## Changes to agents, skills and hooks

The roles (`.claude/agents/`), skills (`.claude/skills/`), golden examples (`factory/golden-examples/`) and hooks (`.claude/hooks/`, `plugin/hooks.json`) decide how every job behaves. A change to them needs:

- an eval result no worse than the baseline (`Eval: evals/results/<run>/scorecard.md` in the pull request description), and
- the maintainer's approval (`Approval: docs/decisions/<file>.md`), added by the maintainer.

A change that makes the always-loaded context bigger also needs `Budget: <why>` in the description. `npm run gate:pr` checks these lines locally.

## Nothing of the factory in the projects it builds

The factory leaves no trace in a project it works on: no files, settings, ignore lines, notes, decision logs, commit or branch words, pull request or issue texts that name the factory, its roles or Telegram. Its notes live in the project's factory home outside the repository. A hook refuses changes that break this, and tests cover it. Keep it that way in every change: a feature that needs to store something about a project stores it in the home.

## Pull requests

- The pull request form asks what you change and why, and how you verified it.
- Keep each pull request to one change, and add `Closes #<n>` for its issue.
- Use prefixed titles and commit messages: `feat:`, `fix:`, `test:`, `docs:`, `refactor:`, `ci:`, `chore:`. Pull requests are squash merged, so the title becomes the commit on `main`.
- An agent reviews the pull request before the merge, except for light tasks and releases, and its review is posted there as a short comment ([details](docs/branch-protection.md#the-review-is-posted-on-the-pull-request)).
- Every pull request should include a test for a code change and keep `npm run check` green.
- Update the [usage guide](docs/usage-guide.md) when the change is visible to the person running the factory: a step that now works flips from 🚧 to ✅.
- Never expose a secret: no tokens, keys, passwords, `.env` contents, Telegram ids, private repository names, local paths or personal data in code, tests, docs, commits, issues, pull requests, eval results or pasted logs. Recorded agent output holds local paths and session ids: strip it to the needed fields. If you find a secret, do not repeat it anywhere; report it privately as [SECURITY.md](SECURITY.md) describes.

## AI-assisted contributions

AI-assisted pull requests are welcome; this project is built by agents. The bar is the same as for any other pull request: you are responsible for what you submit.

Give your agent the [agent skills](https://github.com/FarukValjevac/agent-skills) this project is built with:

- [github-story-to-merge](https://github.com/FarukValjevac/agent-skills/tree/main/skills/github-story-to-merge): one issue, one branch, prefixed commits, a pull request that closes the issue, green checks. This is how changes to the factory are made.
- [agents-md-from-codebase](https://github.com/FarukValjevac/agent-skills/tree/main/skills/agents-md-from-codebase): gives your agent the project's real commands and conventions before it starts.

- **Understand your diff.** If a reviewer asks why a line is there, you should be able to answer.
- **Keep it scoped.** Remove unrelated reformatting and renames before you open the pull request.
- **No invented numbers.** Prices, context sizes and scores come from a source or a run you attach.

Pull requests that are clearly unreviewed output (large unexplained diffs, numbers without sources, tests that do not run) will get change requests or be closed.

## Ideas and questions

Ideas, questions and brainstorming go to [Discussions](https://github.com/FarukValjevac/AI_Factory/discussions): scale, routing, self-hosting, the owner's role. An idea that becomes concrete work becomes an issue.

## Maintainers

[@FarukValjevac](https://github.com/FarukValjevac) maintains the AI Factory: decides the direction and the interfaces, decides what is merged, approves changes to agents and skills, and owns the repository settings.

## Releases

Merged `feat:` and `fix:` pull requests collect in one `chore: release x.y.z` pull request kept by release-please (`release-please.yml`). It can be merged only after the clean install on Mac and Linux passed on its newest commit ([details](docs/branch-protection.md#the-mac-check-runs-before-each-release)). Merging it publishes the GitHub release, and the same workflow runs `release.yml`, which checks the versions, writes `Formula/ai-factory.rb` in [FarukValjevac/homebrew-tap](https://github.com/FarukValjevac/homebrew-tap) from [`packaging/homebrew/ai-factory.rb`](packaging/homebrew/ai-factory.rb) and checks that `brew install` works. The tap push needs the `PACKAGES_TOKEN` secret.

## Reporting issues

[Open an issue](https://github.com/FarukValjevac/AI_Factory/issues/new/choose) and pick a form:

- **Bug report:** the version (`version` in `package.json`), the command, what happened and what you expected.
- **Feature or idea:** the problem and the change you propose; open-ended ideas fit Discussions better.
- **Model eval result:** the model, the capability or task prefix, the settings and the scorecard.

Security problems go through private reporting, not a public issue: see [SECURITY.md](SECURITY.md).
