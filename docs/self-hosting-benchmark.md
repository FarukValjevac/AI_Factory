# Self-hosting benchmark plan

Self-hosting open-weight models is optional. People with their own GPU can run open models next to the
per-token APIs and measure whether it pays; an owner without a GPU never needs it, and nobody rents one for the
owner. This plan says what to measure and how to decide. The kit that runs it is
[#244](https://github.com/FarukValjevac/AI_Factory/issues/244); a filled-in report uses
[self-hosting-report-template.md](self-hosting-report-template.md).

Status: approved by the owner on 2026-12-22 ([#243](https://github.com/FarukValjevac/AI_Factory/issues/243)).

## The question

For one model and one GPU: is a task done on the GPU as good as on the API, and is it cheaper at the load the
factory really has? Speed alone does not answer it, and neither does a price per hour: a GPU that idles most of
the day costs the same as one that is busy.

## Models

Open-weight models that fit one GPU, picked per capability so each has a hosted counterpart to
compare against (pass its current price with `--reference <id>=<in>/<out>`):

| Capability                         | Self-hosted candidate (examples)                                     | API reference                                                                           |
| ---------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `summaries`, `translation`, `docs` | a Gemma or Qwen model in the 7–32B range                             | `anthropic/claude-haiku-5.5`, `mistralai/mistral-5-flash`                               |
| `coding`, `tests` (agent tasks)    | the largest coding model the GPU holds (a Qwen coder, GLM, Devstral) | `anthropic/claude-sonnet-5.6`; the open model's own OpenRouter endpoint when one exists |

Rules: the same weights and quantisation for the whole run (write them in the report); a quantised model is a
different model from the full-precision one on OpenRouter. Prefer the model's own OpenRouter endpoint as the API
reference: then the comparison isolates hosting, not the model.

## Serving

Any OpenAI-compatible server on the person's machine: [Ollama](https://ollama.com) (`http://localhost:11434/v1`),
[vLLM](https://docs.vllm.ai) (`http://localhost:8000/v1`) or [LM Studio](https://lmstudio.ai)
(`http://localhost:1234/v1`). The factory reaches it as the `local` provider through the same gateway as
OpenRouter, so every call lands in the model usage log with its tokens. Use vLLM for throughput numbers (it
batches parallel requests); Ollama and LM Studio are fine for quality and single-request speed.

## Tasks

1. **Capability sets** (cheap, graded by code): every case in `evals/capabilities/summaries/` and
   `evals/capabilities/translation/`, 10 each. Each is one prompt, so the run measures quality, latency and tokens
   per case directly.
2. **Agent tasks** (only for a model meant to code, by hand): two small tasks from `evals/tasks/`,
   `r01-extract-csv-cell` (refactor) and `b01-negative-rounding` (bug fix), with OpenCode pointed at the local
   server as a custom provider. The kit does not automate this yet; it needs a model that handles long tool-use
   loops, so skip it for small models, where the capability sets decide.

## Metrics

| Metric               | How                                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------------------- |
| Quality              | share of cases passed (the capability scorecard), and pass/fail of the agent tasks                       |
| Latency              | milliseconds per case, average over the set (`ms` in `results.json`)                                     |
| Throughput           | output tokens per second for the whole set: sum of output tokens / wall-clock time of the run            |
| Tokens per hour      | (input + output tokens of the set) / wall-clock hours; with vLLM, also at 4 and 8 parallel requests      |
| Cost per case on API | from the usage log, or (input × input price + output × output price) / 1 M with the reference's prices   |
| Cost per case on GPU | GPU cost per hour × wall-clock hours of the set / number of cases                                        |
| Cache hit rate       | cached input tokens / input tokens, where the server reports them (vLLM prefix caching; Ollama does not) |

Run each set three times and report the median: the first run includes loading the model.

## Cost of a GPU hour

- **Own GPU:** the machine is already paid for, so the marginal cost is power: watts under load / 1000 ×
  electricity price per kWh. Add amortisation (purchase price / hours of expected use) only when deciding whether
  to buy one.
- **Rented GPU** (for someone who rents one themselves): the provider's hourly price, plus idle hours that are
  billed anyway.

## Break-even

With `G` the GPU cost per hour, `C` the API cost of one task (from the reference's prices and the task's tokens), and
`N` the tasks per hour the GPU can do at the measured throughput:

- GPU cost per task at full load: `G / N`. Self-hosting is cheaper per task only if `G / N < C`.
- At the real load of `n` tasks per hour (`n ≤ N`), the GPU costs `G` per hour and the API `n × C`.
  Break-even load: `n* = G / C` tasks per hour, that is a utilisation of `n* / N`.
- If `n* > N`, the GPU never pays for this model at these prices. If the factory's real load is below `n*`, use
  the API.

In tokens, for a model whose API price is `p_in` and `p_out` USD per million tokens and whose local throughput is
`t_in` and `t_out` tokens per hour: the GPU pays when `(t_in × p_in + t_out × p_out) / 1 000 000 > G` at the load
actually used.

Quality gates the cost comparison: a local model that passes fewer cases than its API reference is compared with a
cheaper API model of the same score, not with the reference.

## The report

One report per model and machine, from [self-hosting-report-template.md](self-hosting-report-template.md): the
machine and server, the scorecards, the measured speed, the break-even numbers and a recommendation (use local
for capability X, keep the API for Y). The kit (`npm run eval -- selfhost`, see the usage guide) writes it
with the scorecards to `evals/results/self-hosting/<run>/` and fills in everything except the machine and the
recommendation; submit that folder by pull request.

## What this does not cover

Fine-tuning, multi-GPU serving, and running the orchestrator itself on a local model in real jobs. Those come
after a report shows a local model that is good enough and pays.
