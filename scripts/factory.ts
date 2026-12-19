// Factory CLI used by agents and the owner.
//   npm run factory -- decide <card.json>     send a decision card, wait, log it, print the result as JSON
//   npm run factory -- log-decision <card.json> '<result json>'   log an answer given in the session
//   npm run factory -- notify <event> <text>  send an FYI (or skip if the policy says never)
//   npm run factory -- usage-check <usage.jsonl>  FYI on a cache break; exit 4 when broken
//   npm run factory -- run-issue <n>          headless job: issue → PR within budgets; exit 0 done, 5 paused, 1 otherwise
//   npm run factory -- coach [--days 7] [--dry-run]  weekly Agent Coach: failures → PRs (never merged) + digest
//   npm run factory -- garden [--dry-run]     weekly Context Gardener: stale/duplicate/ablated context → one PR + digest
//   npm run factory -- telegram-whoami        show the user IDs that recently wrote to the bot
//   npm run factory -- kickoff [--list]       settle the project's formalities with the owner (Telegram); --list only prints the open ones
//   npm run factory -- kickoff-answer <id> <answer>  record one kickoff answer given in the session
//   npm run factory -- listen                 Telegram hub: owner messages → prompts (stdout), /usage, /status, alerts
//   npm run factory -- inbox-ack <id>         mark a Telegram prompt as picked up by the session
//   npm run factory -- projects [--json]      every registered project: status, milestone, jobs, cost, open work
//   npm run factory -- projects add <owner/repo> [--name n] [--path p] [--status s] [--milestone m]
//   npm run factory -- projects set <name> [--status s] [--milestone m]
// Telegram config: FACTORY_TELEGRAM_BOT_TOKEN and FACTORY_TELEGRAM_OWNER_ID, from the environment
// or ~/.config/ai-factory/.env. Exit code 3 = Telegram not configured (ask in the session instead).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { askOwner, notifyOwner } from "../src/decisions/ask.js";
import { escapeHtml } from "../src/decisions/card.js";
import { CardSchema, ResultSchema } from "../src/decisions/card.js";
import { logDecision } from "../src/decisions/log.js";
import { classify, loadDecisionPolicy, policyRoot } from "../src/decisions/policy.js";
import { telegram, telegramConfigFromEnv, type TelegramConfig } from "../src/telegram/client.js";
import {
  ackInbox,
  addToInbox,
  classifyIncoming,
  ensureSpool,
  HELP_TEXT,
  hubAlive,
  parseUsage,
  spoolDir,
  spoolGetUpdates,
  spoolUpdate,
  unacked,
  usageAlerts,
  usageSummary,
  writeHeartbeat,
} from "../src/telegram/hub.js";
import { findCacheBreaks, type CallUsage } from "../src/usage/stream.js";
import { loadActivation } from "../src/config/activation.js";
import { pauseMarker, runJob } from "../src/jobs/job.js";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { answerPermission } from "../src/decisions/bridge.js";
import type { PermissionRequest } from "../src/decisions/permission.js";
import { factorySource, initProject, repoFromRemote } from "../src/plugin/init.js";
import {
  KICKOFF_FILE,
  loadQuestions,
  openQuestions,
  recordAnswer,
  runKickoff,
} from "../src/kickoff/kickoff.js";
import {
  addProject,
  jobStats,
  loadRegister,
  registerFile,
  setProject,
  STATUSES,
  type Project,
} from "../src/projects/register.js";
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

/** owner/name of this repo, for links in Telegram messages; undefined off GitHub. */
function projectRepo(): string | undefined {
  const r = spawnSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8" });
  return r.status === 0 ? repoFromRemote(r.stdout) : undefined;
}

/** Reads an example image for a card: only files inside the project. */
function readProjectImage(path: string): Uint8Array {
  const full = resolve(root, path);
  if (relative(root, full).startsWith("..") || isAbsolute(relative(root, full)))
    throw new Error(`example image ${path} is outside the project`);
  if (!existsSync(full)) throw new Error(`example image ${path} does not exist`);
  return readFileSync(full);
}

/** A Telegram client; while the hub runs, updates come from its spool (a bot allows only one poller). */
function tgClient(cfg: TelegramConfig) {
  const tg = telegram(cfg);
  const dir = spoolDir();
  return hubAlive(dir, new Date()) ? { ...tg, getUpdates: spoolGetUpdates(dir) } : tg;
}

const cliFactoryDir = () => factorySource(dirname(fileURLToPath(import.meta.url)));
const today = () => new Date().toISOString().slice(0, 10);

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
  return tgClient(cfg);
}

switch (command) {
  case "decide": {
    const card = CardSchema.parse(JSON.parse(readFileSync(args[0] ?? "/dev/stdin", "utf8")));
    const c = classify(loadDecisionPolicy(policyRoot(root)), card.event);
    if (c.class !== "ask") {
      out({ status: "not_needed", class: c.class, event: card.event });
      break;
    }
    if (!telegramConfigFromEnv() && process.env.FACTORY_HEADLESS === "1") {
      // Nobody can answer this run: mark it paused, so the job reports `paused`, not `done`.
      mkdirSync(dirname(pauseMarker(root)), { recursive: true });
      writeFileSync(
        pauseMarker(root),
        JSON.stringify({ reason: `Decision needs the owner and Telegram is not configured: ${card.title}` }) +
          "\n",
      );
    }
    for (const ex of card.examples ?? []) readProjectImage(ex.image); // refuse before anything is sent
    const result = await askOwner(client(), card, {
      timeoutMinutes: c.timeoutMinutes,
      repo: projectRepo(),
      readImage: readProjectImage,
    });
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
    await notifyOwner(client(), event, words.join(" "), projectRepo());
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
    // No job before the owner has settled the project's formalities (factory/kickoff.md).
    const openKickoff = openQuestions(root, loadQuestions(root, cliFactoryDir())).map((q) => q.id);
    if (openKickoff.length) {
      gh(
        `repos/{owner}/{repo}/issues/${n}/comments`,
        "-X",
        "POST",
        "-f",
        `body=🏭 Not started: the project's kickoff is not complete (open: ${openKickoff.join(", ")}). Run \`/factory:kickoff\` or \`node factory/bin/factory.mjs kickoff\`, commit ${KICKOFF_FILE}, then start the job again.`,
      );
      out({ issue: n, status: "needs_kickoff", open: openKickoff });
      process.exit(6);
    }
    const raw = JSON.parse(gh("repos/{owner}/{repo}/issues/" + n)) as {
      number: number;
      title: string;
      body: string | null;
      html_url: string;
    };
    const activation = loadActivation(root);
    const tgConfig = telegramConfigFromEnv();
    const tg = tgConfig ? tgClient(tgConfig) : undefined;
    const pending: Promise<unknown>[] = [];
    const result = runJob(
      root,
      { number: raw.number, title: raw.title, body: raw.body ?? "", url: raw.html_url },
      activation.budgets,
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
            pending.push(notifyOwner(tg, event, text, projectRepo()));
        },
        now: () => new Date(),
      },
      activation.jobs.extra_allowed_tools,
    );
    if (tg && result.status !== "done" && result.status !== "paused") {
      const hint = result.costUsd === 0 ? " Cost $0: likely the Claude usage limit; send /usage." : "";
      pending.push(
        notifyOwner(
          tg,
          "job_stopped",
          `Job #${n} ${result.status}: ${result.summary.slice(0, 300)}${hint}`,
          projectRepo(),
        ),
      );
    }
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
      JSON.stringify(await answerPermission(root, req, tgConfig ? tgClient(tgConfig) : undefined)),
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
    const remote = spawnSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8" });
    out({
      status: "ok",
      ...initProject(factorySource(dirname(fileURLToPath(import.meta.url))), root, {
        file: process.env.FACTORY_REGISTER,
        repo: remote.status === 0 ? repoFromRemote(remote.stdout) : undefined,
        today: new Date().toISOString().slice(0, 10),
      }),
    });
    break;
  }
  case "kickoff": {
    const questions = loadQuestions(root, cliFactoryDir());
    const open = openQuestions(root, questions);
    if (!open.length) {
      out({ status: "complete", file: KICKOFF_FILE });
      break;
    }
    if (args.includes("--list")) {
      out({ status: "open", open });
      break;
    }
    const tgConfig = telegramConfigFromEnv();
    if (!tgConfig) {
      // The session asks instead (/factory:kickoff) and records each answer with kickoff-answer.
      out({ status: "not_configured", open });
      process.exit(3);
    }
    const tg = tgClient(tgConfig);
    const policy = loadDecisionPolicy(policyRoot(root));
    const result = await runKickoff(root, questions, {
      ask: (q) =>
        askOwner(tg, q, { timeoutMinutes: classify(policy, q.event).timeoutMinutes, repo: projectRepo() }),
      log: (q, r) => logDecision(root, q, r, "telegram"),
      day: today,
    });
    out({ ...result, file: KICKOFF_FILE });
    process.exit(result.status === "paused" ? 5 : 0);
    break;
  }
  case "kickoff-answer": {
    const [id, ...words] = args;
    const q = loadQuestions(root, cliFactoryDir()).find((x) => x.id === id);
    if (!q || !words.join(" ").trim()) {
      console.error("usage: factory kickoff-answer <question-id> <answer>  (ids: factory kickoff --list)");
      process.exit(2);
    }
    recordAnswer(root, q, words.join(" "), "session", today());
    const open = openQuestions(root, loadQuestions(root, cliFactoryDir())).map((x) => x.id);
    out({ status: open.length ? "recorded" : "complete", id, open });
    break;
  }
  case "listen": {
    const cfg = telegramConfigFromEnv();
    if (!cfg) {
      out({ status: "not_configured" });
      process.exit(3);
    }
    const tg = telegram(cfg); // the hub itself polls Telegram directly
    const dir = spoolDir();
    ensureSpool(dir);
    if (hubAlive(dir, new Date())) {
      console.error(`Another hub is running (heartbeat in ${dir}/hub.json).`);
      process.exit(1);
    }
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const say = (html: string) => tg.sendMessage(html).catch((e: Error) => console.error(e.message));
    const readUsage = (): string | undefined => {
      const r = spawnSync("claude", ["-p", "/usage", "--output-format", "json", "--no-session-persistence"], {
        cwd: dir,
        encoding: "utf8",
        timeout: 120_000,
      });
      try {
        return r.status === 0 ? (JSON.parse(r.stdout) as { result?: string }).result : undefined;
      } catch {
        return undefined;
      }
    };
    const bin = join(cliFactoryDir(), "bin", "factory.mjs");
    const alerted = new Set<string>();
    const stalled = new Set<number>();
    let usageFailed = false;
    let lastUsage = 0;
    let offset = 0;
    console.log("HUB listening");
    for (;;) {
      const now = new Date();
      writeHeartbeat(dir, now);
      let batch;
      try {
        batch = await tg.getUpdates(offset, 25);
      } catch (e) {
        console.error((e as Error).message);
        await sleep(5000);
        continue;
      }
      offset = batch.nextOffset;
      for (const u of batch.updates) {
        spoolUpdate(dir, u);
        const c = classifyIncoming(u);
        if (c.kind === "prompt") {
          const item = addToInbox(dir, c.text, new Date());
          console.log(`PROMPT ${item.id} ${JSON.stringify(item.text)}`);
          await say(`📥 Passed to Claude (prompt ${item.id}).`);
        } else if (c.kind === "command" && c.name === "help") {
          await say(HELP_TEXT);
        } else if (c.kind === "command" && c.name === "usage") {
          const t = readUsage();
          await say(
            t
              ? `<pre>${escapeHtml(usageSummary(t))}</pre>`
              : "Could not read the usage: is Claude Code logged in?",
          );
        } else if (c.kind === "command" && c.name === "status") {
          const r = spawnSync(process.execPath, [bin, "projects"], {
            cwd: root,
            encoding: "utf8",
            timeout: 120_000,
          });
          await say(`<pre>${escapeHtml((r.stdout || r.stderr || "no projects").slice(0, 3500))}</pre>`);
        }
      }
      for (const i of unacked(dir, new Date(), 5 * 60_000)) {
        if (stalled.has(i.id)) continue;
        stalled.add(i.id);
        await say(
          `⏳ Claude has not picked up your message (prompt ${i.id}) for 5 minutes: the session may have stopped or be busy. /usage shows whether the limit is the reason.`,
        );
      }
      if (Date.now() - lastUsage > 20 * 60_000) {
        lastUsage = Date.now();
        const t = readUsage();
        if (!t && !usageFailed)
          await say("⚠️ Could not read the Claude usage: Claude Code may not be running or logged in.");
        usageFailed = !t;
        for (const a of t ? usageAlerts(parseUsage(t), alerted) : []) await say(escapeHtml(a));
      }
    }
  }
  case "inbox-ack": {
    const id = Number(args[0]);
    if (!Number.isInteger(id) || id <= 0) {
      console.error("usage: factory inbox-ack <prompt-id>");
      process.exit(2);
    }
    ackInbox(spoolDir(), id, new Date());
    out({ status: "acked", id });
    break;
  }
  case "projects": {
    const file = registerFile(root);
    const [sub, ...rest] = args;
    const { values, positionals } = parseArgs({
      args: sub === "add" || sub === "set" ? rest : args,
      allowPositionals: true,
      options: {
        json: { type: "boolean", default: false },
        name: { type: "string" },
        path: { type: "string" },
        status: { type: "string" },
        milestone: { type: "string" },
      },
    });
    if (sub === "add") {
      const repo = positionals[0];
      if (!repo) {
        console.error(
          "usage: factory projects add <owner/repo> [--name n] [--path p] [--status s] [--milestone m]",
        );
        process.exit(2);
      }
      const project = {
        name: values.name ?? repo.split("/")[1] ?? repo,
        repo,
        path: values.path,
        status: (values.status ?? "planned") as Project["status"],
        milestone: values.milestone,
        started: new Date().toISOString().slice(0, 10),
      };
      if (!(STATUSES as readonly string[]).includes(project.status)) {
        console.error(`status must be one of ${STATUSES.join(", ")}`);
        process.exit(2);
      }
      try {
        addProject(file, project);
      } catch (e) {
        console.error((e as Error).message);
        process.exit(2);
      }
      out({ status: "added", project: project.name, file });
      break;
    }
    if (sub === "set") {
      const name = positionals[0];
      if (!name || (values.status === undefined && values.milestone === undefined)) {
        console.error("usage: factory projects set <name> [--status s] [--milestone m]");
        process.exit(2);
      }
      try {
        out({ status: "updated", project: setProject(file, name, values) });
      } catch (e) {
        console.error((e as Error).message);
        process.exit(2);
      }
      break;
    }
    const rows = loadRegister(file).map((p) => {
      const gh = spawnSync("gh", ["api", `repos/${p.repo}/pulls?state=open&per_page=100`, "--jq", "length"], {
        encoding: "utf8",
        timeout: 20_000,
      });
      const issues = spawnSync("gh", ["api", `repos/${p.repo}`, "--jq", ".open_issues_count"], {
        encoding: "utf8",
        timeout: 20_000,
      });
      const pulls = gh.status === 0 ? Number(gh.stdout.trim()) : undefined;
      const openItems = issues.status === 0 ? Number(issues.stdout.trim()) : undefined;
      return {
        ...p,
        jobs: jobStats(file, p),
        github:
          pulls !== undefined && openItems !== undefined
            ? { openIssues: openItems - pulls, openPullRequests: pulls }
            : "unreachable",
      };
    });
    if (values.json) {
      out({ file, projects: rows });
      break;
    }
    if (!rows.length) console.log(`No projects in ${file}. Add one with: factory projects add <owner/repo>`);
    for (const r of rows) {
      const jobs = r.jobs
        ? `${r.jobs.jobs} job(s), $${r.jobs.costUsd.toFixed(2)}` +
          (r.jobs.last ? `, last #${r.jobs.last.issue} ${r.jobs.last.status} on ${r.jobs.last.day}` : "")
        : "no local checkout";
      const gh =
        typeof r.github === "string"
          ? "GitHub unreachable"
          : `${r.github.openIssues} open issue(s), ${r.github.openPullRequests} open PR(s)`;
      console.log(
        `${r.name} (${r.repo}) · ${r.status}${r.milestone ? ` · ${r.milestone}` : ""}\n  ${jobs} · ${gh}`,
      );
    }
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
    const tg = tgConfig ? tgClient(tgConfig) : undefined;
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
          pending.push(notifyOwner(tg, event, text, projectRepo()));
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
      "usage: npm run factory -- decide <card.json> | log-decision <card.json> <result> | notify <event> <text> | usage-check <usage.jsonl> | run-issue <n> | coach [--days 7] [--dry-run] | garden [--dry-run] | permission | init | lead-prompt | telegram-whoami | kickoff [--list] | kickoff-answer <id> <answer> | listen | inbox-ack <id> | projects [add|set]",
    );
    process.exit(2);
}
