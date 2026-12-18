# AI Factory: v1 retro and v2 roadmap

Draft for owner review, written before the v1 acceptance run (#51). Update it with #51's results.

## Where v1 stands

Built and merged (63 pull requests, 59 issues closed):

- The four core roles, hooks, CI gates and context budgets.
- Decision cards with a policy file and a decision log.
- The eval set with runner, scorecard, ablations and role trials.
- Headless jobs from issues, with budgets and guards that a job cannot weaken.
- Weekly Coach and Gardener.
- The plugin install.

Not yet proven:

- Decisions from the phone (Telegram bot, #21, #37).
- Scheduled runs on GitHub Actions (#48, #55; they need the `CLAUDE_CODE_OAUTH_TOKEN` secret).
- Any real app built end to end.

## Retro

What worked:

- **Parallel work in worktrees, with one merge queue.** It made delivery several times faster than issue by issue. Generated files, such as the CLI bundle, are rebuilt on merge instead of being merged.
- **Independent review.** A reviewer that sees only the code found the bug that mattered in #122: the first design passed every unit test but would have dropped all agents and skills.
- **Measuring before deciding.** The cost benchmark showed that a cheaper Implementer makes jobs more expensive, through extra review rounds.
- **Hard guards in code.** Hooks, the agent and skill gate, and budgets do not rely on agents following instructions.

What did not:

- **The eval set is too small to decide on.** One 160-line fixture, one run per task, and 87–100 % pass rates. It catches regressions, but it cannot choose models, roles or context.
- **Fakes stood in for real integrations.** Telegram, Actions and plugin install from GitHub are tested with stand-ins, not end to end.
- **Context drift.** AGENTS.md hit its 2000-token budget several times. Every new rule has to push an old one out.

## v2 priorities, in order

1. **Prove it on a real app.** Replace the v1 acceptance on the eval set with one real job. The owner names a small real app or an issue in a real repo. Measure per job: done without owner edits, review rounds, decisions, cost, time. This is also where model and effort settings and the trial roles get compared, with `evals/results/cost-benchmark-v1` as the baseline.
2. **Close the phone loop.** Set up the Telegram bot and allowlist (#21), approve and deny from the phone (#37), and add the Actions secret so jobs and the weekly runs start from GitHub.
3. **A realistic eval set.** Tasks cut from a mid-size real codebase (10k+ lines), with vague specs, UI and database changes, and three runs per task. The small set stays as a fast regression check.
4. **Role trials on real data.** PM, Test Engineer, Security and Code Scout (draft PRs #140–#143) join only if they help on the realistic set or on real jobs.
5. **Stronger isolation for headless jobs.** A job can still rewrite its guards by running a script it wrote. Run jobs as a separate OS user or in a container, with guards on a read-only mount. Pin the Coach and Gardener runs too.
6. **More stacks.**
   - Python with pytest.
   - Web front ends with browser tests (Playwright).
   - Deploy previews, so the owner can try a change from the phone before merging.
7. **Later, on the same base:** a growth team (landing pages, ads, analytics), as noted in the v1 plan.

## Not planned

- More model or effort variants on the small eval set.
- New roles without a trial.
- Raising the AGENTS.md budget instead of moving detail into skills.
