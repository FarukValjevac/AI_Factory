# Decision policies: keeping the owner from becoming the bottleneck

Every event a project's policy marks `ask` becomes a Telegram card, and the job waits for the answer. With several
products running at once, the owner's attention is the limit. This page covers what the owner can hand to the factory,
what they can never hand over, and how open cards are batched. Issue: [#253](https://github.com/FarukValjevac/AI_Factory/issues/253).

## Delegating by policy

Each project has its own `decisions.yml` in its factory home (a copy of [`factory/decisions.yml`](../factory/decisions.yml)
made by `factory init`). Moving an event from `ask` to `fyi` hands it to the factory: the decision is made and the owner
reads a note. Moving it to `never` hands it over silently. Delegation is per project; the factory's own file is the
default for new projects.

| Kind                                    | Delegable | Why                                                                     |
| --------------------------------------- | --------- | ----------------------------------------------------------------------- |
| `deploy`                                | never     | Changes what real users get                                             |
| `delete_data`                           | never     | Irreversible                                                            |
| `security_exception`                    | never     | A baseline item is skipped; only the owner can accept that risk         |
| `merge_to_main`                         | yes       | CI and the Reviewer gate every merge; the kickoff already offers it     |
| `new_dependency`, `architecture_choice` | yes       | Reviewed in the pull request; reversible                                |
| `spend_over_limit`                      | yes       | The daily and per-job caps in `activation.yml` still stop runaway spend |
| `agent_or_skill_change`                 | yes       | In a project these are the project's own agents and skills              |
| `design_choice`, `scope_change`         | possible  | Usually the owner's taste or intent: delegate only on small projects    |
| `escalation`, `context_contradiction`   | possible  | The factory then picks the safer side and reports it                    |

The three "never" kinds are enforced: a policy that moves `deploy`, `delete_data` or `security_exception` out of `ask`
fails to load (`NEVER_DELEGATED` in [`src/decisions/policy.ts`](../src/decisions/policy.ts)), so every command and job
using that project stops with the reason. Timeouts still never pick an option.

## Batching open cards

When the factory has several open questions at once (a kickoff, or a plan with three choices), it sends them as one
message: `npm run factory -- decide a.json b.json c.json`. Each card keeps its own row of buttons (`1A`, `1B`, `2A`…),
answers are logged one by one, and one **Later** button postpones every card still open. Cards with example pictures or
a diagram still go alone. The result is a JSON array, one entry per card, in order.

## Measuring

The state database counts decisions and jobs per project (`npm run factory -- db summary`). Decisions per completed job
is the number to watch: if it grows, delegate the kinds the owner always answers the same way.

## Next steps

- Send the kickoff questions as one batch instead of one card each.
- Suggest delegations: when the owner has picked the recommended option for a kind N times in a row, propose moving it
  to `fyi` (an owner decision itself).
