// Factory CLI used by agents and the owner.
//   npm run factory -- decide <card.json>     send a decision card, wait, log it, print the result as JSON
//   npm run factory -- log-decision <card.json> '<result json>'   log an answer given in the session
//   npm run factory -- notify <event> <text>  send an FYI (or skip if the policy says never)
//   npm run factory -- telegram-whoami        show the user IDs that recently wrote to the bot
// Telegram config: FACTORY_TELEGRAM_BOT_TOKEN and FACTORY_TELEGRAM_OWNER_ID, from the environment
// or ~/.config/ai-factory/.env. Exit code 3 = Telegram not configured (ask in the session instead).
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { askOwner, notifyOwner } from "../src/decisions/ask.js";
import { CardSchema, ResultSchema } from "../src/decisions/card.js";
import { logDecision } from "../src/decisions/log.js";
import { classify, loadDecisionPolicy } from "../src/decisions/policy.js";
import { telegram, telegramConfigFromEnv } from "../src/telegram/client.js";

const envFile = join(homedir(), ".config", "ai-factory", ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const [command, ...args] = process.argv.slice(2);
const root = process.cwd();
const out = (o: unknown) => console.log(JSON.stringify(o));

function client() {
  const cfg = telegramConfigFromEnv();
  if (!cfg) {
    out({
      status: "not_configured",
      hint: "Set FACTORY_TELEGRAM_BOT_TOKEN and FACTORY_TELEGRAM_OWNER_ID (docs/telegram.md)",
    });
    process.exit(3);
  }
  return telegram(cfg);
}

switch (command) {
  case "decide": {
    const card = CardSchema.parse(JSON.parse(readFileSync(args[0] ?? "/dev/stdin", "utf8")));
    const c = classify(loadDecisionPolicy(root), card.event);
    if (c.class !== "ask") {
      out({ status: "not_needed", class: c.class, event: card.event });
      break;
    }
    const result = await askOwner(client(), card, { timeoutMinutes: c.timeoutMinutes });
    const log = logDecision(root, card, result, "telegram");
    out({ ...result, event: card.event, title: card.title, log });
    break;
  }
  case "log-decision": {
    // For answers collected in the session (AskUserQuestion) instead of Telegram.
    const [cardFile, resultJson] = args;
    if (!cardFile || !resultJson) {
      console.error("usage: npm run factory -- log-decision <card.json> '<result json>'");
      process.exit(2);
    }
    const card = CardSchema.parse(JSON.parse(readFileSync(cardFile, "utf8")));
    const result = ResultSchema.parse(JSON.parse(resultJson));
    out({ status: "logged", log: logDecision(root, card, result, "session") });
    break;
  }
  case "notify": {
    const [event = "note", ...words] = args;
    const c = classify(loadDecisionPolicy(root), event);
    if (c.class === "never") {
      out({ status: "skipped", class: "never" });
      break;
    }
    await notifyOwner(client(), event, words.join(" "));
    out({ status: "sent", class: c.class });
    break;
  }
  case "telegram-whoami": {
    const token = process.env.FACTORY_TELEGRAM_BOT_TOKEN;
    if (!token) {
      out({ status: "not_configured" });
      process.exit(3);
    }
    const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`, {
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json()) as {
      result?: { message?: { from?: { id: number; username?: string } } }[];
    };
    const senders = new Map<number, string | undefined>();
    for (const u of json.result ?? [])
      if (u.message?.from) senders.set(u.message.from.id, u.message.from.username);
    out({ senders: [...senders].map(([id, username]) => ({ id, username })) });
    break;
  }
  default:
    console.error(
      "usage: npm run factory -- decide <card.json> | log-decision <card.json> <result> | notify <event> <text> | telegram-whoami",
    );
    process.exit(2);
}
