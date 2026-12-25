# Decision policies: keeping the owner from becoming the bottleneck

Every event a project's policy marks `ask` becomes a Telegram card, or a question in the session when Telegram is off or not set up, and the job waits for the answer. With several
products running at once, the owner's attention is the limit. This page covers what the owner can hand to the factory,
what they can never hand over, and how open cards are batched. Issue: [#253](https://github.com/FarukValjevac/AI_Factory/issues/253).

## Delegating by policy

Each project has its own `decisions.yml` in its factory home (a copy of [`factory/decisions.yml`](../factory/decisions.yml)
made by `factory init`). Moving an event from `ask` to `fyi` hands it to the factory: the decision is made and the owner
reads a note. Moving it to `never` hands it over silently. Delegation is per project; the factory's own file is the
default for new projects.

The kickoff question "What needs your approval?" does this for you. _Only product choices_ (recommended) moves
`merge_to_main` to `fyi`. _Only crucial decisions_ also moves releases, new dependencies, design and scope choices and
agent or skill changes there; deploys, deleting data, security exceptions and spending over the limit still wait for
you, and so do the kickoff and the audit pick. An answer in your own words changes nothing; edit the file.
To change your mind later: `kickoff-answer approvals "Merges and product choices"`. An option in the home's
`templates/kickoff.yml` sets such classes with `policy: { <event>: ask | fyi | never }`.

| Kind                            | Delegable | Why                                                                                                   |
| ------------------------------- | --------- | ----------------------------------------------------------------------------------------------------- |
| `deploy`                        | never     | Changes what real users get                                                                           |
| `delete_data`                   | never     | Irreversible                                                                                          |
| `security_exception`            | never     | A baseline item is skipped; only the owner can accept that risk                                       |
| `merge_to_main`                 | yes       | CI and the Reviewer gate every merge; the kickoff already offers it                                   |
| `release`                       | yes       | A published version stays public, but a newer one can fix it                                          |
| `new_dependency`                | yes       | Reviewed in the pull request; reversible                                                              |
| `spend_over_limit`              | yes       | The daily and per-job caps in `activation.yml` still stop runaway spend                               |
| `agent_or_skill_change`         | yes       | In a project these are the project's own agents and skills                                            |
| `publish_finding`               | yes       | A problem of the factory itself as an issue in its public repository, without anything of the project |
| `design_choice`, `scope_change` | possible  | Usually the owner's taste or intent: delegate only on small projects                                  |

The three "never" kinds are enforced: a policy that moves `deploy`, `delete_data` or `security_exception` out of `ask`
fails to load (`NEVER_DELEGATED` in [`src/decisions/policy.ts`](../src/decisions/policy.ts)), so every command and job
using that project stops with the reason. Timeouts still never pick an option.

## The same choice for every project

`FACTORY_OWNER_DEFAULTS` holds kickoff answers that count in all your projects, as `<question>=<answer>`, separated by
`;`. In the cloud set it once in the environment's variables, on a computer in the shell profile:

    FACTORY_OWNER_DEFAULTS="approvals=Only crucial decisions"

`init` (every `/factory:start` and `/factory:run` calls it) records the answer where the question is still open and sets
the classes that belong to it; a budget answer sets the caps in `activation.yml`. When you change the variable, the
projects follow at their next start. A class or cap you changed in a project's own files stays, and `notes` in the output names it. If you had set it to the very
class the earlier default asked for, the two cannot be told apart and it moves too; `updated` names every change.

`factory lead-prompt`, which both commands read, turns the project's `decisions.yml` into the session's working rules:
what to ask you, and that everything else goes on without asking. No project needs these rules in its own instructions.

## Technical questions: the factory decides

`architecture_choice`, `escalation` and `context_contradiction` are questions about how to build. By default they are in
`fyi`, and the factory answers them itself, day and night, so no job waits for morning over them
([#475](https://github.com/FarukValjevac/AI_Factory/issues/475)). The Lead still writes the card, and `decide` takes the
recommended option, logs it as decided by "the factory, not the owner" and sends a short note. The work itself still
needs its tests, its review and green CI.

The card goes to the owner after all when

- `owner_needed` gives a reason: the option lowers security, touches secrets or a protection rule, or needs the
  owner's account, key or money (the field is required, so the question is always asked),
- it recommends nothing, or
- the same job has already answered three escalations itself.

A card the owner gets never decides itself: when its time runs out, the work pauses. To answer these questions yourself
in a project, move them back to `ask` in its `decisions.yml`. `factory init` brings this default to an existing home
whose `decisions.yml` you never edited; in an edited one, move them to `fyi` yourself.

## Batching open cards

When the factory has several open questions at once (a kickoff, or a plan with three choices), it sends them as one
message: `npm run factory -- decide a.json b.json c.json`. Each card keeps its own row of buttons (`1A`, `1B`, `2A`…),
answers are logged one by one, and one **Later** button postpones every card still open. Cards with example pictures or
a diagram still go alone. The result is a JSON array, one entry per card, in order.

## Measuring

The state database counts decisions and jobs per project (`npm run factory -- db summary`). Decisions per completed job
is the number to watch: if it grows, delegate the kinds the owner always answers the same way.

## Next steps

- Suggest delegations: when the owner has picked the recommended option for a kind N times in a row, propose moving it
  to `fyi` (an owner decision itself).
