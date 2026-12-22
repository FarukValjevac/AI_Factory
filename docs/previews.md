# Previews of built apps

A preview lets a person open the app the factory built, not only read its tests. Starting one counts as a `deploy`, which
is always the owner's decision ([decision-policies.md](decision-policies.md)). Issue:
[#255](https://github.com/FarukValjevac/AI_Factory/issues/255).

## Local preview (built)

The first backend runs the app on the machine the factory runs on. Set it once in the project's `activation.yml` in its
factory home (never in the project):

```yaml
preview:
  start: docker compose up -d && npm run build && npm start # runs in the project folder until stopped
  url: http://localhost:3000
  stop: docker compose down # optional clean-up after the start command is stopped
```

- `npm run factory -- --project <path> preview` sends you a `deploy` card. Only **Start it** starts the command, in the
  background, and prints the URL. Its output goes to `runs/preview.log` in the home. Silence or **Not now** starts
  nothing (exit 5).
- `preview` again prints the running preview's URL. Only one preview runs per project.
- `preview --stop` stops the start command and every process it started (the process group), then runs `stop`. When the
  stop command fails, the record stays so you can run `preview --stop` again.

## Where previews could run next

| Where                                          | Cost                  | Who can open it             | Needs                                     |
| ---------------------------------------------- | --------------------- | --------------------------- | ----------------------------------------- |
| This machine (built)                           | none                  | you, and your network       | nothing                                   |
| This machine behind a tunnel (e.g. Cloudflare) | free                  | anyone with the link        | the tunnel's command line tool            |
| The SSH worker's server                        | the server you rent   | anyone, through its address | a server ([ssh-worker.md](ssh-worker.md)) |
| A hosting platform (Vercel, Netlify, Fly.io)   | free tier, then usage | anyone with the link        | your account and an API token             |

A hosted backend would follow the same shape: `start` deploys and records what it created, `stop` deletes it.

## Secrets

The app reads its runtime settings the way it does in development (the project's own environment file, which the factory
never reads or copies). A hosted backend's API token belongs in `~/.config/ai-factory/.env` as a `FACTORY_*` variable,
never in the home or the project, and the platform's own secret store holds the app's settings.

## Teardown

A preview runs until it is stopped. Local previews end with `preview --stop` or when the machine shuts down. For hosted
previews, the next step is a time limit set in `activation.yml` after which the watchdog stops the preview and tells
you, so nothing keeps costing money unseen.
