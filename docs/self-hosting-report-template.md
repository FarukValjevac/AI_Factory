# Self-hosting report: {{model}}

How to measure: `docs/self-hosting-benchmark.md`. The kit (`npm run eval -- selfhost`) fills in every `{{…}}`
field and writes this report with its scorecards to `evals/results/self-hosting/<run>/`; the fields in _italics_
and the recommendation are yours. Submit that folder as a pull request.

## Setup

| Field             | Value                                     |
| ----------------- | ----------------------------------------- |
| Date              | {{date}}                                  |
| Model (local)     | {{model}}                                 |
| Weights and quant | _e.g. Q4_K_M, FP8_                        |
| Server            | {{server}}                                |
| GPU and machine   | _e.g. one RTX 4090, 24 GB, 64 GB RAM_     |
| GPU cost per hour | ${{gpu_usd_hour}} (_power only, or rent_) |
| API reference     | {{reference}}                             |
| Scorecards        | {{scorecards}}                            |

## Results

Throughput is output tokens per second over the whole set, one request at a time. API cost per case prices the
local run's own tokens at the reference's prices in `factory/models.yml`.

| Capability | Local score | API score | Avg latency | Output tok/s | Tokens/hour | GPU $/case | API $/case | Break-even load |
| ---------- | ----------- | --------- | ----------- | ------------ | ----------- | ---------- | ---------- | --------------- |
{{rows}}

Break-even load: the tasks per hour at which the GPU costs as much as the API (`G / C`), and that load as a share
of what the GPU can do. Above 100 %: the GPU never pays for this model at these prices.

## Recommendation

_Which capabilities to run locally, which stay on the API, and why (quality first, then cost at your real load)._
