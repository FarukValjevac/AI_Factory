# Run the factory in Claude Code cloud sessions

Work on your projects from the web, your phone or the desktop app, with nothing running on your computer. A cloud session's machine is temporary, so the factory's data (settings, job notes, ledger, decision log, project register) lives in a private GitHub repository that every session clones.

Status: 🚧 the data sync is tested; a full job in a cloud session has not been run yet.

## Set up once

1. Create an empty **private** GitHub repository for the data, for example `ai-factory-data`. It holds notes about your projects, so never make it public.
2. Add the plugin to your claude.ai account at [claude.ai/customize/plugins](https://claude.ai/customize/plugins): add the marketplace `FarukValjevac/AI_Factory`, then the plugin `factory`. Plugins installed on your computer are not available in cloud sessions.
3. In the cloud environment's settings, set `FACTORY_HOMES` to the `projects` folder of the clone, for example `/home/user/ai-factory-data/projects`.
4. Start a session with the project's repository and the data repository, and run `factory data init` once (`node <AI_Factory>/factory/bin/factory.mjs data init`). It checks that the repository is private, and adds the ignore list and the marker that turns the sync on.
5. Moving from your computer: copy `projects.yml` and `projects/` from `~/.local/share/ai-factory/` into the clone, after step 4 so that the ignore list applies.

## What happens in a session

- When a session starts, a hook takes what other sessions saved. After each turn it commits what changed and pushes it to the data repository's `main`. A headless `run-issue` does the same when it ends.
- Two sessions may work at once: ledger lines of both are kept. When both change the same other file, the session tells you, keeps its own version on its machine and pushes nothing until the two are merged.
- `factory data sync` does it by hand. A folder without the marker `.ai-factory-data` is never touched.

## What is not saved

| Left out                                      | Why                                                                  |
| --------------------------------------------- | -------------------------------------------------------------------- |
| Raw logs of each run (`runs/<issue>-<time>/`) | Large; the ledger keeps result and cost                              |
| `factory.db`                                  | Rebuilt from the ledgers and decision logs with `factory db migrate` |
| Hidden acceptance scenarios (`holdout/`)      | The building roles could read them in the clone                      |
| `.env` files and keys                         | Secrets belong in the environment's settings                         |

## Differences from your own computer

- **Decisions** are asked in the session, which you can open on your phone. The Telegram hub needs a machine that is always on; a cloud machine pauses when it is idle.
- **Previews** are reachable only inside the session's machine. Pull the branch and start the app on your computer to try it.
- **Weekly Coach and Gardener** can run as scheduled tasks; the background start of `factory schedule` needs a machine that stays.
