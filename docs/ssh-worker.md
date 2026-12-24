# Run jobs on a rented server (SSH worker)

Jobs run in containers on a small server; the queue, the state database and the project homes stay on your machine. The worker on your machine starts each job over SSH (`ssh <server> docker run ...`), copies the project's home there before the job and back after it, and removes the container, its volume and the job's guards when it ends.

Status: 🚧 the backend is tested with a stubbed `ssh`; this guide has not yet been followed end to end on a real server.

## What you need

- A Linux server with 2 vCPU, 4 GB RAM and 40 GB disk or more (Ubuntu 24.04 is assumed below), reachable over SSH.
- On your machine: `ssh`, `rsync`, this repository, and the factory set up for your projects (`factory init`).
- Your Claude token (`claude setup-token`) and a GitHub token with contents, pull requests and issues (read/write) on the project repositories.

## 1. Prepare the server (once)

Log in as an admin user and run:

```bash
# Docker from the distribution, and rsync
sudo apt-get update && sudo apt-get install -y docker.io rsync git
# A user for the jobs, uid 1000: the containers run as `node` (uid 1000), so the copied homes stay writable for them
sudo useradd --create-home --uid 1000 --shell /bin/bash factory || true
sudo usermod -aG docker factory
sudo install -d -o factory -g factory -m 700 /srv/ai-factory
```

If uid 1000 is taken (Ubuntu's first user often has it), use that user for the jobs instead of creating `factory`.

## 2. Secrets on the server, never in the repository

The jobs read their secrets from one file on the server, readable only by the jobs user. Create it there; do not copy it from your machine with the rest of the repo, and never commit it:

```bash
sudo install -d -m 700 -o factory -g factory /etc/ai-factory
sudo -u factory sh -c 'umask 077; cat > /etc/ai-factory/job.env' <<'EOF'
CLAUDE_CODE_OAUTH_TOKEN=<from claude setup-token>
GH_TOKEN=<fine-grained GitHub token>
FACTORY_TELEGRAM_BOT_TOKEN=<bot token>
FACTORY_TELEGRAM_OWNER_ID=<your Telegram user id>
EOF
```

Drop the Telegram lines if you do not use Telegram (a placeholder would be read as a value).

The worker passes `--env-file /etc/ai-factory/job.env` to `docker run`; no secret travels over SSH or appears in a command line. Secrets in your own `~/.config/ai-factory/.env` are not sent to the server.

## 3. Build the runner image on the server

```bash
sudo -iu factory
git clone https://github.com/FarukValjevac/AI_Factory.git && cd AI_Factory
docker build -t ai-factory-runner -f docker/runner/Dockerfile .
```

Rebuild it after you update the factory (`git pull`, then the same `docker build`).

## 4. SSH from your machine with a key

```bash
ssh-copy-id factory@<server>
ssh -o BatchMode=yes factory@<server> docker ps   # must work without a password prompt
```

The worker uses `BatchMode`: it never asks for a password. A `Host` alias in `~/.ssh/config` works as `--host`.

## 5. Run the worker

On your machine, in this repository:

```bash
npm run factory -- --project <path to the project> queue add <issue>
npm run factory -- worker --host factory@<server> --once
```

Without `--once` the worker keeps taking jobs from the queue. Options: `--remote-dir` (default `/srv/ai-factory`, where homes and guards are copied), `--env-file` (default `/etc/ai-factory/job.env`), `--image` (default `ai-factory-runner`).

Each job's output comes back in the project's home as `runs/container-<id>-<start time>.log`, with the job's notes, runs and ledger; `npm run factory -- db summary` shows its status and cost.

## Check it worked

- `queue list` no longer shows the job; `db summary` counts it as finished.
- On the server, `docker ps -a --filter label=ai-factory.job` and `docker volume ls` show nothing left behind.
- The pull request for the issue is open on GitHub.

## Limits

- One job at a time per worker. Start a second worker (another terminal or server) for more; the queue never gives two workers the same repository.
- Copying back overwrites files in the home that changed on both sides while the job ran; avoid editing a project's home during its job. Which issues run or wait here is not overwritten, except the job's own wait.
- Keep your machine on while the worker runs: the queue and the homes live there. Moving them to the server is a later step.
