#!/usr/bin/env bash
# Works one issue headless inside the runner container: factory-job <owner/repo> <issue>.
# Needs GH_TOKEN and CLAUDE_CODE_OAUTH_TOKEN (or ANTHROPIC_API_KEY) in the environment; FACTORY_HOME is mounted.
set -euo pipefail
if [ $# -ne 2 ]; then
  echo "usage: factory-job <owner/repo> <issue>" >&2
  exit 2
fi
repo="$1"
issue="$2"
gh auth setup-git
git config --global user.name "${GIT_AUTHOR_NAME:-ai-factory[bot]}"
git config --global user.email "${GIT_AUTHOR_EMAIL:-ai-factory@users.noreply.github.com}"
gh repo clone "$repo" /work/repo
exec node /opt/factory/factory/bin/factory.mjs --project /work/repo run-issue "$issue"
