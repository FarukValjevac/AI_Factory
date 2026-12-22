# Capability evals

Evals for capabilities that are not agent work ([docs/capabilities.md](../../docs/capabilities.md)): one prompt per
case, graded by code, so a run is cheap and repeatable. A folder per capability, a file per case:
`evals/capabilities/<capability>/<id>.yml`, where the file name is the id.

```yaml
id: s01-red-ci-run # a letter, two digits, a slug
capability: summaries
instruction: Summarise this job log ... # the system message
input: | # the user message: synthetic, never project data, paths or keys
  ...
max_tokens: 2000 # optional, default 2000 (reasoning models think within it); length checks keep answers short
grade: # every check is optional; a case passes when all of its checks pass
  must_contain: # each item must appear, case-insensitive; a list means "one of these"
    - [failed, stopped]
    - "2.41"
  must_not_contain: [merged] # case-insensitive
  verbatim: ["{count}", "<b>"] # exact, case-sensitive: placeholders, markup
  max_words: 60
  max_lines: 5
  language: de # en or de, from common words
rubric: The tone stays friendly. # optional: only checked with --judge <model>
reference: "Job 418 stopped: ..." # a good answer by hand; a test checks it passes the checks above
```

Sets: `summaries` (job logs, scorecards, audits, incidents, reviews) and `translation` (UI texts, emails and logs,
English to German and German to English), 10 cases each. Every input is made up for the set: no real project,
person, path or key. Keep checks fair: a list of alternatives for every fact a good answer may word differently,
and a `reference` that passes them.

Run a set on one or more models through the model gateway (`src/models/gateway.ts`), with each call in the
model usage log:

```sh
npm run eval -- capability summaries --models mistralai/mistral-5-flash,anthropic/claude-haiku-5.5
FACTORY_MODEL_PROVIDER=fake npm run eval -- capability summaries --models fake/any   # offline, free
```

Each run writes `evals/results/capabilities/<run>/` (`--run <name>`, default `<capability>-<date>`):
`scorecard.md` with a row per model (cases passed, score = share passed, total cost, cost per case, average
latency) and the failed cases with their reasons, and `results.json` with every answer. `--record` also sets
`evals.<capability>: { score, date, run }` of each model in `factory/models.yml`, which `factory models` shows;
a model with a failed call or an unfinished set gets no score. Contributors: see CONTRIBUTING.md.

`--max-usd` (default 0.3) stops before the next call once the run has spent that much. `--judge <model>` asks
that model PASS or FAIL for cases with a `rubric`, after the checks pass. The code is `src/evals/capability.ts`.
