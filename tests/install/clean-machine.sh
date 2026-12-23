#!/usr/bin/env bash
# Follows the README's install steps with an empty home folder and checks what a new user sees at each step.
# Needs NODE_DIR, GH_DIR and CLAUDE_DIR (folders holding the three tools) and GH_TOKEN (read access is enough).
# Starts no session and calls no model. Run by .github/workflows/install.yml.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
export HOME="$work/home"
unset CLAUDE_PROJECT_DIR CLAUDE_CONFIG_DIR FACTORY_HOME FACTORY_HOMES FACTORY_REGISTER
token=$GH_TOKEN
unset GH_TOKEN GITHUB_TOKEN
mkdir -p "$HOME" "$work/node" "$work/gh" "$work/claude" "$work/app"
ln -s "$NODE_DIR/node" "$work/node/node"
ln -s "$GH_DIR/gh" "$work/gh/gh"
ln -s "$CLAUDE_DIR/claude" "$work/claude/claude"
base=/usr/bin:/bin
all="$work/claude:$work/node:$work/gh:$base"

# expect <what> <text that must appear> <command...>: shows the output, fails without the text or with a stack trace.
expect() {
  local what=$1 text=$2 output
  shift 2
  output=$("$@" 2>&1) || true
  printf '== %s\n%s\n' "$what" "$output"
  if [[ "$output" != *"$text"* ]]; then echo "FAILED: expected \"$text\"" && exit 1; fi
  if [[ "$output" == *"    at "* ]]; then echo "FAILED: a stack trace" && exit 1; fi
}

PATH=$all claude plugin marketplace add "$repo" </dev/null
PATH=$all claude plugin install factory@ai-factory </dev/null
expect "the plugin is installed" "factory@ai-factory" env PATH="$all" claude plugin list
plugin=$(PATH=$all claude plugin list --json </dev/null | PATH=$all node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () =>
    console.log(JSON.parse(s).find((p) => p.id === "factory@ai-factory").installPath))')
factory="$plugin/factory/bin/factory.mjs"
hook=$(PATH=$all node -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).hooks.SessionStart[0].hooks[0].command' "$plugin/plugin/hooks.json")

for tool in node gh; do
  if PATH=$base command -v "$tool" >/dev/null; then echo "FAILED: $tool is in $base, cannot test without it" && exit 1; fi
done

cd "$work/app"
git init -q .
expect "a session without Node.js" "guards are NOT running" env PATH="$base" sh -c "$hook"
expect "init without gh and remote" "(gh) is missing" env PATH="$work/node:$base" node "$factory" init
expect "init without a remote" "no GitHub remote" env PATH="$all" node "$factory" init
expect "work without a remote" "no GitHub remote" env PATH="$all" node "$factory" work
git remote add origin https://github.com/FarukValjevac/AI_Factory.git
expect "work without gh" "(gh) is missing" env PATH="$work/node:$base" node "$factory" work
expect "work without a login" "gh auth login" env PATH="$all" node "$factory" work
expect "init with everything" '"missing":[]' env PATH="$all" GH_TOKEN="$token" node "$factory" init
expect "work with everything" "#" env PATH="$all" GH_TOKEN="$token" node "$factory" work
expect "the user's own projects only" "AI_Factory" env PATH="$all" GH_TOKEN="$token" node "$factory" projects
if [[ $(git status --porcelain) ]]; then echo "FAILED: the project was changed" && git status --short && exit 1; fi
echo "All install steps work."
