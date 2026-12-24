# Telegram setup

You steer the factory from Telegram with **two bots**:

| Bot              | What it does                                                          | Used by                               |
| ---------------- | --------------------------------------------------------------------- | ------------------------------------- |
| **Chat bot**     | Chat with Claude Code and approve tool calls (`yes <id>` / `no <id>`) | Claude Code's Telegram channel plugin |
| **Decision bot** | Decision cards with buttons and diagrams, FYIs, digests               | `npm run factory -- decide/notify`    |

Why two: Telegram lets only one program poll a bot for updates. The channel plugin and the decision bridge would steal each other's messages on a shared bot.

You enter every token yourself in your terminal. Never paste a token into a chat with Claude, an issue or a file in this repo.

## 1. Create the bots

In Telegram, open **@BotFather**:

1. `/newbot` → name it e.g. "Factory Chat" → copy the token.
2. `/newbot` again → e.g. "Factory Decisions" → copy the token.
3. Send any message to **each** bot (bots cannot write to you first).

## 2. Chat bot: Claude Code channel

Requires Bun (`bun --version`) and Claude Code logged in with claude.ai.

```text
/plugin install telegram@claude-plugins-official        # in Claude Code; choose user scope
/telegram:configure <chat-bot-token>
```

Restart Claude Code in your project with the channel on, running the Lead:

```sh
claude --agent lead --channels plugin:telegram@claude-plugins-official
```

Message the chat bot; it replies with a pairing code. In Claude Code:

```text
/telegram:access pair <code>
/telegram:access policy allowlist
```

Keep the session running in `tmux` (or another terminal that stays open); the bot only answers while it runs. If the marketplace is missing: `/plugin marketplace add anthropics/claude-plugins-official`.

Backup without Telegram: `/remote-control` in the session, then open it in the Claude mobile app; enable push in `/config`.

## 3. Decision bot: factory cards

Create `~/.config/ai-factory/.env` (outside any repo; the factory's hooks block agents from reading `.env` files):

```sh
mkdir -p ~/.config/ai-factory && chmod 700 ~/.config/ai-factory
cat > ~/.config/ai-factory/.env <<'ENV'
FACTORY_TELEGRAM_BOT_TOKEN=<decision-bot-token>
FACTORY_TELEGRAM_OWNER_ID=
ENV
chmod 600 ~/.config/ai-factory/.env
```

Find your user ID (after you messaged the decision bot):

```sh
npm run factory -- telegram-whoami
```

Put the `id` into `FACTORY_TELEGRAM_OWNER_ID`. Only that ID is ever messaged or listened to.

## 4. Test it

```sh
cat > /tmp/card.json <<'JSON'
{ "event": "architecture_choice", "title": "Test card", "context": "Checking the decision bot works.",
  "options": [{ "label": "It works" }, { "label": "Something is off" }], "recommended": 0,
  "diagram": "graph LR; Factory-->Telegram-->You" }
JSON
npm run factory -- decide /tmp/card.json
```

You should get the card with a diagram and buttons. Tap one: the command prints `{"status":"answered",...}` and writes `decision-log/0001-test-card.md` in the factory home (`factory home` prints it; delete that file afterwards).

## 5. Cloud sessions: alerts with a link

In a Claude cloud session the factory never waits for Telegram: an idle machine pauses, and only one program may poll a
bot. It sends each question that needs you as one message with a link, and you answer in the session: a reply typed in Telegram
does not reach it. While the hub still runs on a computer, it saves such a reply for the next session you open there. Other notes stay in the session. One bot serves all projects, also the decision bot from step 3 while a computer listens to it.

Once, in the settings of the cloud environment your projects use (never in a chat):

1. **Network access**: allow `api.telegram.org`, and keep the package managers allowed.
2. **Environment variables**: `FACTORY_TELEGRAM_BOT_TOKEN` and `FACTORY_TELEGRAM_OWNER_ID`, the same values as in step 3. Everyone who uses the environment can read them; a network secret does not work, because Telegram expects the token in the address.
3. Start a new session, so that it has the new values.

Not covered yet: questions of a headless job (`run-issue`) in a cloud session, such as a risky command or its merge. The job pauses or leaves its pull request open, and no alert is sent.

Only the factory reads these variables: a project that does not use it sends nothing. When a message could not be sent,
the question is still asked in the session, and `decide` prints the reason as `alert_error`.

## Switch it off and on

`factory telegram off` switches Telegram off on a computer and `factory telegram on` switches it on again; `status` says which. It sets one line, `FACTORY_TELEGRAM=off`, in `~/.config/ai-factory/.env`. The bots, the token and your ID stay. A running hub stops within half a minute, and a card that was waiting is asked in the session; after `on`, the next session you open starts it again (restart a `factory worker` that was started while it was off).

In the cloud, add the variable `FACTORY_TELEGRAM=off` to the environment, and remove it to switch Telegram on. For the GitHub workflows, set it as a repository variable.

While it is off, every question is asked in the session, and a headless job that needs an answer pauses. The chat bot (step 2) is separate: it runs only in a session you start with `--channels`.

## Security

- Allowlist only your own user ID, on both bots. Anyone allowlisted on the chat bot can approve shell commands.
- Bot chats are not end-to-end encrypted: cards link to PRs and files instead of containing code or data.
- Rotate a token in @BotFather (`/revoke`) if it ever leaks; gitleaks blocks it from being committed.

## The hub keeps itself current

`factory listen` (the hub, [usage guide](usage-guide.md)) watches the bundle it runs, `factory/bin/factory.mjs`. When the file changes, the hub confirms the messages it has handled, starts the new bundle with the same arguments and output, and exits. Telegram hands any message not yet handled to the new hub, so nothing is lost or answered twice. Nothing to restart by hand after an update.
