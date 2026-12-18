// Factory CLI used by agents and the owner.
//   npm run factory -- decide <card.json>     send a decision card, wait, log it, print the result as JSON
//   npm run factory -- log-decision <card.json> '<result json>'   log an answer given in the session
//   npm run factory -- notify <event> <text>  send an FYI (or skip if the policy says never)
//   npm run factory -- usage-check <usage.jsonl>  FYI on a cache break; exit 4 when broken
//   npm run factory -- run-issue <n>          headless job: issue → PR within budgets; exit 0 done, 5 paused, 1 otherwise
//   npm run factory -- telegram-whoami        show the user IDs that recently wrote to the bot
// Telegram config: FACTORY_TELEGRAM_BOT_TOKEN and FACTORY_TELEGRAM_OWNER_ID, from the environment
// or ~/.config/ai-factory/.env. Exit code 3 = Telegram not configured (ask in the session instead).
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { askOwner, notifyOwner } from "../src/decisions/ask.js";
import { CardSchema, ResultSchema } from "../src/decisions/card.js";
import { logDecision } from "../src/decisions/log.js";
import { classify, loadDecisionPolicy } from "../src/decisions/policy.js";
import { telegram, telegramConfigFromEnv } from "../src/telegram/client.js";
import { findCacheBreaks, type CallUsage } from "../src/usage/stream.js";
import { loadActivation } from "../src/config/activation.js";
import { runJob } from "../src/jobs/job.js";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { answerPermission } from "../src/decisions/bridge.js";
import type { PermissionRequest } from "../src/decisions/permission.js";
import { factorySource, initProject } from "../src/plugin/init.js";

const envFile = join(homedir(), ".config", "ai-factory", ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const [command, ...args] = process.argv.slice(2);
const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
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
  case "usage-check": {
    // Reads a per-call usage log (JSONL of CallUsage) and sends a cache_break FYI when a conversation
    // stopped reading the cache. Exit 0 healthy, 4 broken (after notifying, if Telegram is set up).
    const [logFile] = args;
    if (!logFile) {
      console.error("usage: npm run factory -- usage-check <run.usage.jsonl>");
      process.exit(2);
    }
    const calls = readFileSync(logFile, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as CallUsage);
    const broken = findCacheBreaks(calls);
    if (!broken.length) {
      out({ status: "healthy", calls: calls.length });
      break;
    }
    const text = `Cache break in ${logFile}: ${broken.join(", ")} paid for the full prompt 3+ calls in a row. Something in the prefix changes between calls (a timestamp, a reordered tool list, an edited system file).`;
    if (telegramConfigFromEnv()) await notifyOwner(client(), "cache_break", text);
    out({ status: "broken", agents: broken, notified: Boolean(telegramConfigFromEnv()) });
    process.exit(4);
    break;
  }
  case "run-issue": {
    // Headless job: the Lead works the issue and opens a PR, within the budgets in factory/activation.yml.
    const n = Number(args[0]);
    if (!Number.isInteger(n) || n <= 0) {
      console.error("usage: npm run factory -- run-issue <issue-number>");
      process.exit(2);
    }
    const gh = (...a: string[]) => {
      const r = spawnSync("gh", ["api", ...a], { cwd: root, encoding: "utf8" });
      if (r.status !== 0) throw new Error(`gh api ${a[0]} failed: ${r.stderr.trim()}`);
      return r.stdout;
    };
    const raw = JSON.parse(gh("repos/{owner}/{repo}/issues/" + n)) as {
      number: number;
      title: string;
      body: string | null;
      html_url: string;
    };
    const tgConfig = telegramConfigFromEnv();
    const tg = tgConfig ? telegram(tgConfig) : undefined;
    const pending: Promise<unknown>[] = [];
    const result = runJob(
      root,
      { number: raw.number, title: raw.title, body: raw.body ?? "", url: raw.html_url },
      loadActivation(root).budgets,
      {
        claude: (a, env) =>
          spawnSync("claude", a, {
            cwd: root,
            encoding: "utf8",
            env: { ...process.env, ...env },
            maxBuffer: 256 * 1024 * 1024,
            stdio: ["ignore", "pipe", "inherit"],
          }).stdout ?? "",
        findPullRequest: (issue) => {
          const pulls = JSON.parse(gh("repos/{owner}/{repo}/pulls?state=open&per_page=50")) as {
            html_url: string;
            body: string | null;
          }[];
          return pulls.find((p) => new RegExp(`(closes|fixes|resolves) #${issue}\\b`, "i").test(p.body ?? ""))
            ?.html_url;
        },
        comment: (issue, text) => {
          gh(`repos/{owner}/{repo}/issues/${issue}/comments`, "-X", "POST", "-f", `body=${text}`);
        },
        notify: (event, text) => {
          if (tg && classify(loadDecisionPolicy(root), event).class !== "never")
            pending.push(notifyOwner(tg, event, text));
        },
        now: () => new Date(),
      },
    );
    await Promise.allSettled(pending);
    out(result);
    process.exit(result.status === "done" ? 0 : result.status === "paused" ? 5 : 1);
    break;
  }
  case "permission": {
    // PermissionRequest hook handler (see .claude/hooks/permission-bridge.mjs): request on stdin, decision on stdout.
    const req = JSON.parse(readFileSync(0, "utf8")) as PermissionRequest;
    const tgConfig = telegramConfigFromEnv();
    process.stdout.write(
      JSON.stringify(await answerPermission(root, req, tgConfig ? telegram(tgConfig) : undefined)),
    );
    break;
  }
  case "lead-prompt": {
    // The Lead's instructions (without front matter) for /factory:start, read from the factory that ships this CLI.
    const lead = join(
      factorySource(dirname(fileURLToPath(import.meta.url))),
      "..",
      ".claude",
      "agents",
      "lead.md",
    );
    process.stdout.write(readFileSync(lead, "utf8").replace(/^---\n[\s\S]*?\n---\n/, ""));
    break;
  }
  case "init": {
    out({ status: "ok", ...initProject(factorySource(dirname(fileURLToPath(import.meta.url))), root) });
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
      "usage: npm run factory -- decide <card.json> | log-decision <card.json> <result> | notify <event> <text> | usage-check <usage.jsonl> | run-issue <n> | permission | init | lead-prompt | telegram-whoami",
    );
    process.exit(2);
}
