// Factory CLI used by agents and the owner.
//   npm run factory -- decide <card.json>     send a decision card, wait, log it, print the result as JSON
//   npm run factory -- log-decision <card.json> '<result json>'   log an answer given in the session
//   npm run factory -- notify <event> <text>  send an FYI (or skip if the policy says never)
//   npm run factory -- usage-check <usage.jsonl>  FYI on a cache break; exit 4 when broken
//   npm run factory -- run-issue <n>          headless job: issue → PR within budgets; exit 0 done, 5 paused, 1 otherwise
//   npm run factory -- coach [--days 7] [--dry-run]  weekly Agent Coach: failures → PRs (never merged) + digest
//   npm run factory -- garden [--dry-run]     weekly Context Gardener: stale/duplicate/ablated context → one PR + digest
//   npm run factory -- telegram-whoami        show the user IDs that recently wrote to the bot
// Telegram config: FACTORY_TELEGRAM_BOT_TOKEN and FACTORY_TELEGRAM_OWNER_ID, from the environment
// or ~/.config/ai-factory/.env. Exit code 3 = Telegram not configured (ask in the session instead).
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { askOwner, notifyOwner } from "../src/decisions/ask.js";
import { CardSchema, ResultSchema } from "../src/decisions/card.js";
import { logDecision } from "../src/decisions/log.js";
import { classify, loadDecisionPolicy, policyRoot } from "../src/decisions/policy.js";
import { telegram, telegramConfigFromEnv } from "../src/telegram/client.js";
import { findCacheBreaks, type CallUsage } from "../src/usage/stream.js";
import { loadActivation } from "../src/config/activation.js";
import { runJob } from "../src/jobs/job.js";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { answerPermission } from "../src/decisions/bridge.js";
import type { PermissionRequest } from "../src/decisions/permission.js";
import { factorySource, initProject } from "../src/plugin/init.js";
import { parseArgs } from "node:util";
import {
  ciFailures,
  evalFailures,
  overrideFailures,
  reviewFailures,
  type WorkflowRun,
} from "../src/learning/failures.js";
import { runWeekly, type PullRequest, type WeeklyItem, type WeeklyRole } from "../src/learning/weekly.js";
import {
  ablationFindings,
  deadCommands,
  duplicateRules,
  expandGlobs,
  knownCommands,
  stalePaths,
} from "../src/learning/garden.js";
import { loadBudgetConfig } from "../src/context/budgets.js";
import { loadAblationConfig } from "../src/evals/ablate.js";

const envFile = join(homedir(), ".config", "ai-factory", ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const [command, ...args] = process.argv.slice(2);
const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const out = (o: unknown) => console.log(JSON.stringify(o));

function ghApi(...a: string[]): string {
  const r = spawnSync("gh", ["api", ...a], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`gh api ${a[0]} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

/** Repo paths changed in commits of the last `days` days. */
function changedInLastDays(days: number): Set<string> {
  const r = spawnSync("git", ["log", `--since=${days} days ago`, "--name-only", "--pretty=format:"], {
    cwd: root,
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`git log failed: ${r.stderr.trim()}`);
  return new Set(r.stdout.split("\n").filter(Boolean));
}

function claudeHeadless(a: string[], env: Record<string, string>): string {
  return (
    spawnSync("claude", a, {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, ...env },
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "inherit"],
    }).stdout ?? ""
  );
}

/** The Coach's input: failed evals, red CI, review blockers and owner overrides of the last `days` days. */
function collectFailures(days: number): WeeklyItem[] {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const changed = changedInLastDays(days);
  const recent = (p: string) => changed.has(p);
  const runs = (
    JSON.parse(ghApi(`repos/{owner}/{repo}/actions/runs?created=>=${since.slice(0, 10)}&per_page=100`)) as {
      workflow_runs: WorkflowRun[];
    }
  ).workflow_runs;
  return [
    ...evalFailures(root, recent),
    ...ciFailures(runs),
    ...reviewFailures(root, recent),
    ...overrideFailures(root, recent),
  ];
}

/** The Gardener's input: stale paths and dead commands in context and docs, duplicate rules, ablation verdicts. */
function collectFindings(): WeeklyItem[] {
  const context = expandGlobs(root, loadBudgetConfig(root).prefix_files);
  const documented = expandGlobs(root, [...loadBudgetConfig(root).prefix_files, "README.md", "docs/*.md"]);
  return [
    ...stalePaths(root, documented),
    ...deadCommands(root, documented, knownCommands(root)),
    ...duplicateRules(root, context),
    ...ablationFindings(root, loadAblationConfig(root)),
  ];
}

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
    const c = classify(loadDecisionPolicy(policyRoot(root)), card.event);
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
    const c = classify(loadDecisionPolicy(policyRoot(root)), event);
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
          if (tg && classify(loadDecisionPolicy(policyRoot(root)), event).class !== "never")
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
  case "coach":
  case "garden": {
    // Weekly self-improvement: coach = the week's failures → fix PRs; garden = stale, dead, duplicate and
    // ablated context → one PR. Both never merge; the owner gets a digest. --dry-run only prints the input.
    const { values } = parseArgs({
      args,
      options: { days: { type: "string", default: "7" }, "dry-run": { type: "boolean", default: false } },
    });
    const role: WeeklyRole = command === "coach" ? "coach" : "gardener";
    const items: WeeklyItem[] = role === "coach" ? collectFailures(Number(values.days)) : collectFindings();
    if (values["dry-run"]) {
      out({ role, items });
      break;
    }
    const tgConfig = telegramConfigFromEnv();
    const tg = tgConfig ? telegram(tgConfig) : undefined;
    const pending: Promise<unknown>[] = [];
    const result = runWeekly(root, role, items, loadActivation(root).budgets.job_max_usd, {
      claude: claudeHeadless,
      pullRequests: (label, from) =>
        (
          JSON.parse(
            ghApi("repos/{owner}/{repo}/pulls?state=all&sort=created&direction=desc&per_page=50"),
          ) as (PullRequest & {
            created_at: string;
            labels: { name: string }[];
          })[]
        ).filter((p) => p.created_at >= from.slice(0, 19) && p.labels.some((l) => l.name === label)),
      notify: (event, text) => {
        console.error(text);
        if (tg && classify(loadDecisionPolicy(policyRoot(root)), event).class !== "never")
          pending.push(notifyOwner(tg, event, text));
      },
      now: () => new Date(),
    });
    await Promise.allSettled(pending);
    out(result);
    process.exit(result.status === "failed" ? 1 : 0);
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
      "usage: npm run factory -- decide <card.json> | log-decision <card.json> <result> | notify <event> <text> | usage-check <usage.jsonl> | run-issue <n> | coach [--days 7] [--dry-run] | garden [--dry-run] | permission | init | lead-prompt | telegram-whoami",
    );
    process.exit(2);
}
