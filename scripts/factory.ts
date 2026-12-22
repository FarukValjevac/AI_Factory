// Factory CLI used by agents and the owner. Run it from the factory checkout (node <factory>/factory/bin/factory.mjs,
// or npm run factory -- in the checkout) in a project folder, or with --project <path>. Everything it keeps about a
// project lives in the project's factory home (src/projects/home.ts), never in the project.
//   npm run factory -- init                   create and fill the project's home, register the project
//   npm run factory -- migrate-out            move factory/, .factory/ and the decision log out of the project
//   npm run factory -- home                   print the project's home
//   npm run factory -- preview [--stop]       start (on the owner's approval) or stop a local preview of the app
//   npm run factory -- decide <card.json>...  send a decision card (several: one message), wait, log, print JSON
//   npm run factory -- log-decision <card.json> '<result json>'   log an answer given in the session
//   npm run factory -- notify <event> <text>  send an FYI (or skip if the policy says never)
//   npm run factory -- usage-check <usage.jsonl>  FYI on a cache break; exit 4 when broken
//   npm run factory -- run-issue <n> [--no-accept]  headless job: issue → PR within budgets, then the final
//                                             acceptance and merge card (#254); exit 0 done, 5 paused,
//                                             6 needs_kickoff or needs_audit, 7 incomplete (no final PR), 1 otherwise
//   npm run factory -- coach [--days 7] [--dry-run]  weekly Agent Coach: failures → PRs (never merged) + digest
//   npm run factory -- garden [--dry-run]     weekly Context Gardener: stale/duplicate/ablated context → one PR + digest
//   npm run factory -- selfcheck              do the project's checks catch planted defects? (selfcheck.yml in the home);
//                                             exit 0 all caught, 8 when one escapes
//   npm run factory -- audit [--no-review] [--no-card] [--budget tokens]  intake audit of an existing repository:
//                                             checks without a model on a fresh clone, a model review of a sample
//                                             (claude -p, no tools), a ranked report in audit/<time>/ in the home,
//                                             then a card: the picked findings become issues. Exit 3 no Telegram,
//                                             5 paused
//   npm run factory -- audit-pick <numbers|all|none>  the owner's pick given in the session
//   npm run factory -- audit --skip           the owner skips the audit of existing code; jobs may start
//   npm run factory -- acceptance [--ref r] [--base b] [--all]   hidden scenarios touched by r (default HEAD) since
//                                             b (default main); exit 0 pass or none, 9 fail
//   npm run factory -- schedule [install|remove|status]  weekly Coach + Gardener on this machine (launchd on macOS,
//                                             else a crontab line to add), Mondays 07:00
//   npm run factory -- telegram-whoami        show the user IDs that recently wrote to the bot
//   npm run factory -- kickoff [--list]       settle the project's formalities with the owner (Telegram); --list only prints the open ones
//   npm run factory -- kickoff-answer <id> <answer>  record one kickoff answer given in the session
//   npm run factory -- listen                 Telegram hub: owner messages → prompts (stdout), /usage, /status, /jobs,
//                                             alerts, watchdog every 5 min (WAKE lines on stdout)
//   npm run factory -- inbox-ack <id>         mark a Telegram prompt as picked up by the session
//   npm run factory -- agents [list|search <words>|show <name>|add <agent.md>]  the agent library (never deletes)
//   npm run factory -- models [--capability c] [--json]  the model registry (factory/models.yml)
//   npm run factory -- depth <job> [--json]   per task of the job's plan.md: its check depth and the checks to
//                                             run and to skip (docs/check-depth.md)
//   npm run factory -- delegate <capability> [--input file|-] [--image file]... [--audio file]... [--out file] [--task t] [--product p] [--project-data] [--session id]
//                                             one task to the model routed for it (factory/routing.yml): the
//                                             answer to stdout or --out, the model and cost to stderr
//   npm run factory -- status                 model routing (free-only switch, today's spend against the caps),
//                                             then the projects
//   npm run factory -- projects [--json]      every registered project: status, milestone, jobs, cost, open work
//   npm run factory -- projects add <owner/repo> [--name n] [--path p] [--status s] [--milestone m]
//   npm run factory -- projects set <name> [--status s] [--milestone m]
// Telegram config: FACTORY_TELEGRAM_BOT_TOKEN and FACTORY_TELEGRAM_OWNER_ID, from the environment
// or ~/.config/ai-factory/.env. Exit code 3 = Telegram not configured (ask in the session instead).
import {
  addAgent,
  agentsArg,
  coreAgents,
  findAgent,
  type LibraryAgent,
  libraryDirs,
  listLibrary,
  logAgentUse,
  parseAgent,
  projectAgents,
  searchLibrary,
} from "../src/agents/library.js";
import { keepAwake } from "../src/power/keep-awake.js";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { askOwner, askOwnerBatch, notifyOwner } from "../src/decisions/ask.js";
import { escapeHtml } from "../src/decisions/card.js";
import { transcribeVoice, transcriptMessage } from "../src/telegram/voice.js";
import { CardSchema, ResultSchema } from "../src/decisions/card.js";
import { logDecision } from "../src/decisions/log.js";
import { classify, loadHomePolicy } from "../src/decisions/policy.js";
import { telegram, telegramConfigFromEnv, type TelegramConfig } from "../src/telegram/client.js";
import {
  ackInbox,
  addToInbox,
  classifyIncoming,
  ensureSpool,
  HELP_TEXT,
  handOver,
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
import { loadSelfcheck, selfcheck, selfcheckFile } from "../src/selfcheck/selfcheck.js";
import { checksSummary, runChecks, type CheckResult } from "../src/audit/checks.js";
import { gitTree, review } from "../src/audit/review.js";
import {
  applyPick,
  auditDone,
  hasExistingCode,
  skipAudit,
  checkFindings,
  latestAudit,
  parseNumbers,
  pickFindings,
  rank,
  readFindings,
  renderReport,
} from "../src/audit/report.js";
import { changedFiles, holdoutDir, loadAcceptance, runAcceptance } from "../src/acceptance/acceptance.js";
import { evidenceLines, finalAcceptance, mergeCard } from "../src/acceptance/final.js";
import { criteriaOutcome, parseCriteria, readCriteriaReport } from "../src/jobs/criteria.js";
import { protectedFolderWarning, WEEKLY_LABEL, weeklyCron, weeklyPlist } from "../src/schedule/weekly.js";
import {
  closeQuestion,
  findingHtml,
  freshFindings,
  jobsText,
  loadWatchState,
  openQuestion,
  readJobs,
  saveWatchState,
  wakeLine,
  watch,
  WATCH_EVERY_MS,
  type OpenPull,
  type WatchProject,
} from "../src/watchdog/watchdog.js";
import { loadActivation } from "../src/config/activation.js";
import {
  CAPABILITIES,
  type Capability,
  loadRegistry,
  modelLine,
  withCapability,
} from "../src/models/registry.js";
import { freeOnly, loadRouting } from "../src/models/routing.js";
import { attachFile, mediaDir, saveImages } from "../src/models/media.js";
import { routerFromEnv, RoutingError, spentToday } from "../src/models/router.js";
import { shortenReport } from "../src/jobs/digest.js";
import { type ChatMessage, modelUsageLog } from "../src/models/gateway.js";
import { compact, openSession, saveSession, sessionsDir, summaryPrompt } from "../src/models/session.js";
import { currentPreview, startPreview, stopPreview } from "../src/preview/preview.js";
import { FACTORY_VERSION } from "../src/version.js";
import { closesIssue, jobExitCode, pauseMarker, runJob, trustedAuthor } from "../src/jobs/job.js";
import { checksFor, planDepths } from "../src/jobs/depth.js";
import { parseComposeLs } from "../src/jobs/hygiene.js";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { answerPermission } from "../src/decisions/bridge.js";
import type { PermissionRequest } from "../src/decisions/permission.js";
import { factorySource, initProject, migrateOut } from "../src/plugin/init.js";
import {
  factoryHome,
  home as homePaths,
  homesBase,
  isInside,
  projectName,
  projectRoot,
  readRegisterEntries,
  remoteRepo,
  stateDb,
} from "../src/projects/home.js";
import { backupState, importHome, openState, summary } from "../src/state/db.js";
import { enqueue, listQueue } from "../src/queue/queue.js";
import { simulationReport } from "../src/queue/simulate.js";
import { localBackend, sshBackend } from "../src/workers/backend.js";
import { workOne } from "../src/workers/worker.js";
import { loadQuestions, openQuestions, recordAnswer, runKickoff } from "../src/kickoff/kickoff.js";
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
  staleStatuses,
} from "../src/learning/garden.js";
import { loadBudgetConfig } from "../src/context/budgets.js";
import { loadAblationConfig } from "../src/evals/ablate.js";

const envFile = join(homedir(), ".config", "ai-factory", ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const argv = process.argv.slice(2);
// Commands ignore flags they do not know: without this, `audit --help` ran a real audit.
if (argv[0] === "--version") {
  console.log(FACTORY_VERSION);
  process.exit(0);
}
if (argv.includes("--help")) {
  console.log("Commands and their flags: docs/usage-guide.md, and the header of scripts/factory.ts.");
  process.exit(0);
}
// --project <path> (anywhere on the line) picks the project; default: CLAUDE_PROJECT_DIR, else the current folder.
const projectFlag = argv.indexOf("--project");
const projectArg = projectFlag >= 0 ? argv.splice(projectFlag, 2)[1] : undefined;
const [command, ...args] = argv;
const root = projectRoot(resolve(projectArg ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd()));
const out = (o: unknown) => console.log(JSON.stringify(o));

const cliFactoryDir = () => factorySource(dirname(fileURLToPath(import.meta.url)));
/** The factory checkout (it holds .claude-plugin/): loaded with --plugin-dir by headless jobs. */
const factoryRoot = () => dirname(cliFactoryDir());
const cliPath = () => join(cliFactoryDir(), "bin", "factory.mjs");
const register = () => registerFile(factoryRoot());
/** The project's factory home: config, notes, runs, state and decision log, outside the project. */
const home = factoryHome(root, register());

/** The home's config, or a clear stop when `factory init` has not run for this project. */
function requireHome(): string {
  if (!existsSync(homePaths.activation(home))) {
    console.error(`No factory home for ${root} (${home}). Run: factory init --project ${root}`);
    process.exit(2);
  }
  return home;
}

/** owner/name of this repo, for links in Telegram messages; undefined off GitHub. */
function projectRepo(): string | undefined {
  return remoteRepo(root);
}

/** Reads an example image for a card: only files inside the project or its home. */
function readProjectImage(path: string): Uint8Array {
  const full = resolve(root, path);
  if (!isInside(root, full) && !isInside(home, full))
    throw new Error(`example image ${path} is outside the project and its home`);
  if (!existsSync(full)) throw new Error(`example image ${path} does not exist`);
  return readFileSync(full);
}

/** A Telegram client; while the hub runs, updates come from its spool (a bot allows only one poller). */
function tgClient(cfg: TelegramConfig) {
  const tg = telegram(cfg);
  const dir = spoolDir();
  return hubAlive(dir, new Date()) ? { ...tg, getUpdates: spoolGetUpdates(dir) } : tg;
}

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

/** A weekly role's headless run: it may write cards and notes to the factory home (run `factory init` once). */
function claudeHeadless(a: string[], env: Record<string, string>): string {
  return (
    spawnSync("claude", [...a, "--add-dir", home], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, FACTORY_HOME: home, FACTORY_CLI: cliPath(), ...env },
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
  const recentInHome = (p: string) => statSync(join(home, p)).mtimeMs >= Date.now() - days * 86_400_000;
  const runs = (
    JSON.parse(ghApi(`repos/{owner}/{repo}/actions/runs?created=>=${since.slice(0, 10)}&per_page=100`)) as {
      workflow_runs: WorkflowRun[];
    }
  ).workflow_runs;
  return [
    ...evalFailures(root, recent),
    ...ciFailures(runs, (id) =>
      (
        JSON.parse(ghApi(`repos/{owner}/{repo}/actions/runs/${id}/jobs`)) as { jobs: { steps?: unknown[] }[] }
      ).jobs.every((j) => !j.steps?.length),
    ),
    ...reviewFailures(home, recentInHome),
    ...overrideFailures(home, recentInHome),
  ];
}

/** The repository's closed issue numbers; empty when GitHub cannot be read (the status check then finds nothing). */
function closedIssues(): Set<number> {
  const r = spawnSync(
    "gh",
    ["issue", "list", "--state", "closed", "--limit", "2000", "--json", "number", "-q", ".[].number"],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  return new Set(r.status === 0 ? r.stdout.split("\n").filter(Boolean).map(Number) : []);
}

/** The Gardener's input: stale paths and dead commands in context and docs, duplicate rules, ablation verdicts. */
function collectFindings(): WeeklyItem[] {
  const context = expandGlobs(root, loadBudgetConfig(root).prefix_files);
  const documented = expandGlobs(root, [...loadBudgetConfig(root).prefix_files, "README.md", "docs/*.md"]);
  return [
    ...stalePaths(root, documented),
    ...deadCommands(root, documented, knownCommands(root)),
    ...staleStatuses(root, expandGlobs(root, ["*.md", "docs/*.md"]), closedIssues()),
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

/** A new issue in the project's GitHub repository; returns its URL. */
function createProjectIssue(title: string, body: string): string {
  const repo = projectRepo();
  if (!repo) throw new Error(`${root} has no GitHub remote: cannot create issues`);
  const r = spawnSync("gh", ["issue", "create", "-R", repo, "--title", title, "--body", body], {
    cwd: root,
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`gh issue create failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

/** Existing code and no finished or skipped audit: the audit runs before the first job. */
function auditPending(): boolean {
  const tracked = spawnSync("git", ["-C", root, "ls-files"], { encoding: "utf8" }).stdout ?? "";
  return hasExistingCode(tracked.split("\n").filter(Boolean)) && !auditDone(homePaths.audit(home));
}

/** Runs `audit` for this project with the same CLI and returns its exit code. */
function runAuditNow(): number {
  const self = [...process.execArgv, process.argv[1]!, "--project", root, "audit"];
  return spawnSync(process.execPath, self, { stdio: "inherit" }).status ?? 1;
}

/** Imports every factory home's ledger and decision log into the state database (idempotent); returns the counts. */
function syncState(): { jobs: number; decisions: number } {
  const db = openState(stateDb());
  const repos = new Map(readRegisterEntries(register()).map((e) => [e.name, e.repo]));
  const total = { jobs: 0, decisions: 0 };
  const base = homesBase();
  for (const name of existsSync(base) ? readdirSync(base) : []) {
    const h = join(base, name);
    if (!statSync(h).isDirectory()) continue;
    const n = importHome(db, name, repos.get(name) ?? name, h);
    total.jobs += n.jobs;
    total.decisions += n.decisions;
  }
  db.close();
  return total;
}

keepAwake(command);

switch (command) {
  case "decide": {
    if (args.length > 1) {
      // Several open decisions: one Telegram message, a row of buttons per card (#253).
      requireHome();
      const policy = loadHomePolicy(home);
      const cards = args.map((f) => CardSchema.parse(JSON.parse(readFileSync(f, "utf8"))));
      const classes = cards.map((c) => classify(policy, c.event));
      if (classes.some((c) => c.class !== "ask")) {
        console.error(
          "decide with several cards takes only events the policy asks about; send the others alone",
        );
        process.exit(2);
      }
      const question = openQuestion(home, `${cards.length} decisions`, new Date());
      let results;
      try {
        results = await askOwnerBatch(client(), cards, {
          timeoutMinutes: Math.min(...classes.map((c) => c.timeoutMinutes)),
          repo: projectRepo(),
        });
      } finally {
        closeQuestion(question);
      }
      out(
        cards.map((card, i) => {
          const result = results[i]!;
          return {
            ...result,
            event: card.event,
            title: card.title,
            log: logDecision(home, card, result, "telegram"),
          };
        }),
      );
      break;
    }
    const card = CardSchema.parse(JSON.parse(readFileSync(args[0] ?? "/dev/stdin", "utf8")));
    requireHome();
    const c = classify(loadHomePolicy(home), card.event);
    if (c.class !== "ask") {
      out({ status: "not_needed", class: c.class, event: card.event });
      break;
    }
    if (!telegramConfigFromEnv() && process.env.FACTORY_HEADLESS === "1") {
      // Nobody can answer this run: mark it paused, so the job reports `paused`, not `done`.
      mkdirSync(dirname(pauseMarker(home)), { recursive: true });
      writeFileSync(
        pauseMarker(home),
        JSON.stringify({ reason: `Decision needs the owner and Telegram is not configured: ${card.title}` }) +
          "\n",
      );
    }
    for (const ex of card.examples ?? []) readProjectImage(ex.image); // refuse before anything is sent
    // While the card waits, the watchdog knows the job waits for the owner (not stuck) and reminds after 1 h.
    const question = openQuestion(home, card.title, new Date());
    let result;
    try {
      result = await askOwner(client(), card, {
        timeoutMinutes: c.timeoutMinutes,
        repo: projectRepo(),
        readImage: readProjectImage,
      });
    } finally {
      closeQuestion(question);
    }
    const log = logDecision(home, card, result, "telegram");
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
    out({ status: "logged", log: logDecision(home, card, result, "session") });
    break;
  }
  case "notify": {
    const [event = "note", ...words] = args;
    const c = classify(loadHomePolicy(requireHome()), event);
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
    // Headless job: the Lead works the issue and opens a PR, within the budgets in the home's activation.yml.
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
    requireHome();
    // No job before the owner has settled the project's formalities (kickoff.md in the home). Only the owner hears
    // about it: nothing is posted to the project (lesson 42).
    // On existing code the audit comes first too: finished (the owner picked) or skipped.
    const openKickoff = openQuestions(home, loadQuestions(home, cliFactoryDir())).map((q) => q.id);
    const needsAudit = !openKickoff.length && auditPending();
    if (openKickoff.length || needsAudit) {
      const text = needsAudit
        ? `Job #${n} not started: the audit of the existing code has not finished. Run \`factory audit --project ${root}\` (or \`audit --skip\`), then start the job again.`
        : `Job #${n} not started: the kickoff is not complete (open: ${openKickoff.join(", ")}). Run \`factory kickoff --project ${root}\`, then start the job again.`;
      const cfg = telegramConfigFromEnv();
      if (cfg) await notifyOwner(tgClient(cfg), "job_stopped", text, projectRepo()).catch(() => undefined);
      console.error(text);
      out({ issue: n, status: needsAudit ? "needs_audit" : "needs_kickoff", open: openKickoff });
      process.exit(6);
    }
    const raw = JSON.parse(gh("repos/{owner}/{repo}/issues/" + n)) as {
      number: number;
      title: string;
      body: string | null;
      html_url: string;
      author_association?: string;
    };
    if (!trustedAuthor(raw.author_association)) {
      console.error(
        `Job #${n} not started: its author is not the owner or a collaborator (${raw.author_association ?? "unknown"}). Copy the request into an issue of your own.`,
      );
      out({ issue: n, status: "untrusted_author" });
      process.exit(7);
    }
    const activation = loadActivation(home, "activation.yml");
    // Only the library agents this project's activation names are loaded (the agent library, #296).
    const library = projectAgents(
      activation.roles,
      activation.levels,
      coreAgents(factoryRoot()),
      libraryDirs(factoryRoot()),
    );
    if (library.unknown.length) {
      console.error(
        `Job #${n} not started: ${homePaths.activation(home)} names roles found neither in the factory nor in the agent library: ${library.unknown.join(", ")} (factory agents list).`,
      );
      out({ issue: n, status: "unknown_roles", roles: library.unknown });
      process.exit(2);
    }
    let agents: { file: string; names: string[] } | undefined;
    if (library.agents.length) {
      const jobDir = join(homePaths.jobs(home), String(n));
      mkdirSync(jobDir, { recursive: true });
      const file = join(jobDir, "agents.json");
      writeFileSync(file, JSON.stringify(agentsArg(library.agents, library.models), null, 2) + "\n");
      agents = { file, names: library.agents.map((a) => a.name) };
      logAgentUse(libraryDirs(factoryRoot()), {
        day: new Date().toISOString().slice(0, 10),
        project: projectName(root),
        issue: n,
        agents: agents.names,
      });
    }
    const tgConfig = telegramConfigFromEnv();
    const tg = tgConfig ? tgClient(tgConfig) : undefined;
    const pending: Promise<unknown>[] = [];
    const result = runJob(
      { root, home, pluginDir: factoryRoot(), cli: cliPath(), agents, orchestrator: activation.orchestrator },
      { number: raw.number, title: raw.title, body: raw.body ?? "", url: raw.html_url },
      activation.budgets,
      {
        claude: (a, env, logFile, bin = "claude") => {
          // stdout goes straight into the attempt log, so the watchdog sees the job's progress while it runs.
          const fd = openSync(logFile, "w");
          try {
            spawnSync(bin, a, {
              cwd: root,
              env: { ...process.env, ...env },
              stdio: ["ignore", fd, "inherit"],
            });
          } finally {
            closeSync(fd);
          }
          return readFileSync(logFile, "utf8");
        },
        findPullRequest: (issue) => {
          // Read-only: the job's final pull request, open or merged into the default branch (task pull requests
          // into the job's own branch do not count).
          const base = (JSON.parse(gh("repos/{owner}/{repo}")) as { default_branch: string }).default_branch;
          const pulls = JSON.parse(
            gh(`repos/{owner}/{repo}/pulls?state=all&base=${encodeURIComponent(base)}&per_page=100`),
          ) as { html_url: string; body: string | null; state: string; merged_at: string | null }[];
          return pulls.find((p) => (p.state === "open" || p.merged_at) && closesIssue(p.body, issue))
            ?.html_url;
        },
        updateIssue: (issue, body, comment) => {
          gh(`repos/{owner}/{repo}/issues/${issue}`, "-X", "PATCH", "-f", `body=${body}`);
          if (comment) gh(`repos/{owner}/{repo}/issues/${issue}/comments`, "-f", `body=${comment}`);
        },
        notify: (event, text) => {
          console.error(text);
          if (tg && classify(loadHomePolicy(home), event).class !== "never")
            pending.push(
              // The end-of-job report goes through the cheap summaries model; anything else as it is.
              (event === "run_finished" || event === "budget_warning"
                ? shortenReport(text, (call) => routerFromEnv(factoryRoot(), home).chat(call))
                : Promise.resolve(text)
              ).then((t) => notifyOwner(tg, event, t, projectRepo())),
            );
        },
        now: () => new Date(),
        // Compose projects of job helpers in worktrees (lesson 45); docker absent or unreadable: no cleanup.
        docker: {
          list: () => {
            const r = spawnSync("docker", ["compose", "ls", "-a", "--format", "json"], {
              encoding: "utf8",
              timeout: 30_000,
            });
            return r.status === 0 ? parseComposeLs(r.stdout) : undefined;
          },
          down: (name) => {
            spawnSync("docker", ["compose", "-p", name, "down", "-v"], { stdio: "ignore", timeout: 180_000 });
          },
        },
        realRoot: realpathSync(root),
        // The main checkout's state after the run (lesson 46): read-only.
        checkout: () => {
          const git = (...a: string[]) => {
            const r = spawnSync("git", a, { cwd: root, encoding: "utf8" });
            if (r.status !== 0) throw new Error(r.stderr.trim());
            return r.stdout;
          };
          const head = spawnSync("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], {
            cwd: root,
            encoding: "utf8",
          });
          const defaultBranch =
            head.status === 0
              ? head.stdout.trim().replace(/^origin\//, "")
              : (JSON.parse(gh("repos/{owner}/{repo}")) as { default_branch: string }).default_branch;
          return {
            branch: git("rev-parse", "--abbrev-ref", "HEAD").trim(),
            defaultBranch,
            porcelain: git("status", "--porcelain"),
          };
        },
      },
      activation.jobs.extra_allowed_tools,
    );
    // Final acceptance (#254): check the job's pull request on a fresh copy and get the merge decided.
    let acceptance: { passed: boolean; merged: boolean; evidence: string[]; decision?: string } | undefined;
    const prNumber = Number(/\/pull\/(\d+)/.exec(result.pullRequest ?? "")?.[1]);
    if (result.status === "done" && prNumber && !args.includes("--no-accept")) {
      try {
        const git = (...a: string[]) => {
          const r = spawnSync("git", a, { cwd: root, encoding: "utf8" });
          if (r.status !== 0) throw new Error(`git ${a[0]} failed: ${r.stderr.trim()}`);
          return r.stdout.trim();
        };
        const defaultBranch = (JSON.parse(gh("repos/{owner}/{repo}")) as { default_branch: string })
          .default_branch;
        git("fetch", "-q", "origin", defaultBranch);
        git("fetch", "-q", "origin", `pull/${prNumber}/head`);
        const sha = git("rev-parse", "FETCH_HEAD");
        const body = raw.body ?? "";
        const crit = criteriaOutcome(body, readCriteriaReport(join(homePaths.jobs(home), String(n))));
        const boxes = parseCriteria(body);
        const holdout = holdoutDir(projectName(root, register()));
        const report = finalAcceptance({
          root,
          sha,
          base: `origin/${defaultBranch}`,
          link: activation.jobs.final_link,
          check: activation.jobs.final_check,
          checkTimeoutSeconds: activation.jobs.final_check_timeout_seconds,
          holdout: existsSync(join(holdout, "scenarios.yml"))
            ? { dir: holdout, cfg: loadAcceptance(holdout) }
            : undefined,
          criteria: { ...crit, total: boxes.length, alreadyTicked: boxes.filter((b) => b.checked).length },
          evidenceDir: join(homePaths.runs(home), `${n}-acceptance-${Date.now()}`),
          criteriaFile: join(homePaths.jobs(home), String(n), "criteria.json"),
        });
        const evidence = evidenceLines(report);
        const merge = () =>
          spawnSync("gh", ["pr", "merge", String(prNumber), "--squash", "--delete-branch"], {
            cwd: root,
            encoding: "utf8",
          }).status === 0;
        const policy = classify(loadHomePolicy(home), "merge_to_main");
        acceptance = {
          passed: report.passed,
          merged: false,
          evidence: [...evidence, `Evidence: ${report.evidence}`],
        };
        if (policy.class === "ask") {
          if (tg) {
            const card = mergeCard(
              { number: n, title: raw.title },
              { number: prNumber, url: result.pullRequest as string },
              report,
              result.costUsd,
            );
            // While the card waits, the watchdog knows the run waits for the owner, not that it is stuck.
            const question = openQuestion(home, card.title, new Date());
            let answer;
            try {
              answer = await askOwner(tg, card, {
                timeoutMinutes: policy.timeoutMinutes,
                repo: projectRepo(),
              });
            } finally {
              closeQuestion(question);
            }
            logDecision(home, card, answer, "telegram");
            acceptance.decision = answer.status === "answered" ? answer.option : answer.status;
            if (answer.status === "answered" && answer.index === 0) acceptance.merged = merge();
          } else {
            acceptance.decision = "no_telegram";
          }
        } else if (report.passed) {
          // The owner's policy leaves merging to the factory: only a fully passed acceptance merges.
          acceptance.merged = merge();
          if (tg)
            pending.push(
              notifyOwner(
                tg,
                "run_finished",
                `#${n} accepted and merged (#${prNumber}).\n${evidence.join("\n")}`,
                projectRepo(),
              ),
            );
        } else if (tg) {
          pending.push(
            notifyOwner(
              tg,
              "job_stopped",
              `#${n}: not merged, acceptance failed (#${prNumber}).\n${evidence.join("\n")}`,
              projectRepo(),
            ),
          );
        }
      } catch (e) {
        acceptance = {
          passed: false,
          merged: false,
          evidence: [`Acceptance could not run: ${(e as Error).message}`],
        };
        if (tg)
          pending.push(notifyOwner(tg, "job_stopped", `#${n}: ${acceptance.evidence[0]}`, projectRepo()));
      }
    }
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
    try {
      syncState();
    } catch (e) {
      console.error(`warning: state database not updated: ${(e as Error).message}`);
    }
    out({ ...result, ...(acceptance ? { acceptance } : {}) });
    process.exit(jobExitCode(result.status));
    break;
  }
  case "permission": {
    // PermissionRequest hook handler (see .claude/hooks/permission-bridge.mjs): request on stdin, decision on stdout.
    const req = JSON.parse(readFileSync(0, "utf8")) as PermissionRequest;
    const tgConfig = telegramConfigFromEnv();
    process.stdout.write(
      JSON.stringify(await answerPermission(home, req, tgConfig ? tgClient(tgConfig) : undefined)),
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
    // An interactive session has no FACTORY_HOME or FACTORY_CLI: give the absolute paths.
    process.stdout.write(
      [
        "",
        "## Paths for this session",
        "",
        `- Factory home (FACTORY_HOME): ${home}`,
        `- Job notes: ${homePaths.jobs(home)}/<job>/ (outside the repository; never commit them)`,
        `- Factory CLI (<cli> in the instructions): \`node ${cliPath()} <command>\`, with the path written out.`,
        "",
      ].join("\n"),
    );
    break;
  }
  case "init": {
    // The name comes from the register once the project is in it, so register before choosing the home.
    const report = initProject(cliFactoryDir(), root, home, {
      file: register(),
      repo: projectRepo(),
      today: today(),
    });
    const settled = factoryHome(root, register());
    if (settled !== home) {
      console.error(`The project's home is ${settled}, not ${home}; run init again.`);
      process.exit(1);
    }
    out({ status: "ok", ...report });
    break;
  }
  case "migrate-out": {
    const report = migrateOut(root, home);
    out({ status: report.conflicts.length ? "conflicts" : "copied", ...report });
    process.exit(report.conflicts.length ? 1 : 0);
    break;
  }
  case "home": {
    console.log(home);
    break;
  }
  case "kickoff": {
    requireHome();
    const questions = loadQuestions(home, cliFactoryDir());
    const open = openQuestions(home, questions);
    const audit = auditPending() ? "pending" : "done_or_not_needed";
    if (!open.length) {
      out({ status: "complete", file: homePaths.kickoff(home), audit });
      // On existing code the audit runs before the first job.
      if (audit === "pending" && !args.includes("--list")) process.exit(runAuditNow());
      break;
    }
    if (args.includes("--list")) {
      out({ status: "open", open, audit });
      break;
    }
    const tgConfig = telegramConfigFromEnv();
    if (!tgConfig) {
      // The session asks instead (/factory:kickoff) and records each answer with kickoff-answer.
      out({ status: "not_configured", open });
      process.exit(3);
    }
    const tg = tgClient(tgConfig);
    const policy = loadHomePolicy(home);
    const result = await runKickoff(home, questions, {
      ask: (q) =>
        askOwner(tg, q, { timeoutMinutes: classify(policy, q.event).timeoutMinutes, repo: projectRepo() }),
      // Several questions per message (#388); one with pictures or a diagram still comes alone.
      askBatch: (qs) =>
        askOwnerBatch(tg, qs, {
          timeoutMinutes: Math.min(...qs.map((q) => classify(policy, q.event).timeoutMinutes)),
          repo: projectRepo(),
        }),
      log: (q, r) => logDecision(home, q, r, "telegram"),
      day: today,
    });
    out({ ...result, file: homePaths.kickoff(home), audit });
    if (result.status === "paused") process.exit(5);
    process.exit(audit === "pending" ? runAuditNow() : 0);
    break;
  }
  case "kickoff-answer": {
    const [id, ...words] = args;
    requireHome();
    const q = loadQuestions(home, cliFactoryDir()).find((x) => x.id === id);
    if (!q || !words.join(" ").trim()) {
      console.error("usage: factory kickoff-answer <question-id> <answer>  (ids: factory kickoff --list)");
      process.exit(2);
    }
    recordAnswer(home, q, words.join(" "), "session", today());
    const open = openQuestions(home, loadQuestions(home, cliFactoryDir())).map((x) => x.id);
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
    const bin = cliPath();
    // The watchdog's view of the register: every project with a home; collisions only where work goes on.
    const watched = (): WatchProject[] => {
      try {
        return loadRegister(register()).map((p) => ({
          name: p.name,
          repo: p.repo,
          home: join(homesBase(), p.name),
          collisions: p.status === "in_progress" || p.status === "paused",
        }));
      } catch (e) {
        console.error((e as Error).message);
        return [];
      }
    };
    const openPulls = (repo: string): OpenPull[] | undefined => {
      const r = spawnSync(
        "gh",
        ["pr", "list", "-R", repo, "--state", "open", "--limit", "50", "--json", "number,baseRefName,files"],
        { encoding: "utf8", timeout: 60_000 },
      );
      try {
        return r.status === 0 ? (JSON.parse(r.stdout) as OpenPull[]) : undefined;
      } catch {
        return undefined;
      }
    };
    // Collisions count only between pull requests into the default branch; it rarely changes, so it is read once.
    const defaults = new Map<string, string>();
    const defaultBranch = (repo: string): string | undefined => {
      if (!defaults.has(repo)) {
        const r = spawnSync(
          "gh",
          ["repo", "view", repo, "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"],
          {
            encoding: "utf8",
            timeout: 30_000,
          },
        );
        if (r.status === 0 && r.stdout.trim()) defaults.set(repo, r.stdout.trim());
      }
      return defaults.get(repo);
    };
    const watchState = loadWatchState(dir);
    let lastWatch = 0;
    const alerted = new Set<string>();
    const stalled = new Set<number>();
    let usageFailed = false;
    let lastUsage = 0;
    let offset = 0;
    // Transcripts waiting for the owner's tap, by voice message id; kept in memory, so a restart expires them.
    const transcripts = new Map<number, string>();
    console.log("HUB listening");
    // A newer bundle (an update or rebuild) takes over from this hub, so merged fixes reach it without a manual restart.
    const builtAt = existsSync(bin) ? statSync(bin).mtimeMs : undefined;
    for (;;) {
      if (builtAt !== undefined && existsSync(bin) && statSync(bin).mtimeMs !== builtAt) {
        console.log("HUB restarting on the updated factory");
        await handOver(dir, tg, offset, () =>
          spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
            detached: true,
            stdio: "inherit",
          }).unref(),
        );
        process.exit(0);
      }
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
        } else if (c.kind === "voice") {
          try {
            const text = await transcribeVoice(
              tg,
              (call) => routerFromEnv(factoryRoot()).chat(call),
              c.fileId,
            );
            if (!text) throw new Error("empty transcript");
            transcripts.set(c.messageId, text);
            const m = transcriptMessage(c.messageId, text);
            await tg.sendMessage(m.html, m.markup);
          } catch (e) {
            await say(
              `Could not transcribe the voice message: ${escapeHtml((e as Error).message.slice(0, 300))}`,
            );
          }
        } else if (c.kind === "voice-answer") {
          const text = transcripts.get(c.voiceId);
          transcripts.delete(c.voiceId);
          if (c.messageId) await tg.clearButtons(c.messageId).catch(() => undefined);
          if (text && c.send) {
            const item = addToInbox(dir, text, new Date());
            console.log(`PROMPT ${item.id} ${JSON.stringify(item.text)}`);
            await tg
              .answerCallback(c.callbackId, `Passed to Claude (prompt ${item.id})`)
              .catch(() => undefined);
          } else {
            const why = text ? "Discarded" : "This transcript has expired: send the voice message again";
            await tg.answerCallback(c.callbackId, why).catch(() => undefined);
          }
        } else if (c.kind === "command" && c.name === "help") {
          await say(HELP_TEXT);
        } else if (c.kind === "command" && c.name === "usage") {
          const t = readUsage();
          await say(
            t
              ? `<pre>${escapeHtml(usageSummary(t))}</pre>`
              : "Could not read the usage: is Claude Code logged in?",
          );
        } else if (c.kind === "command" && c.name === "jobs") {
          const now = new Date();
          await say(
            jobsText(
              watched().flatMap((p) => readJobs(p.home, p.name, p.repo)),
              now,
            ),
          );
        } else if (c.kind === "command" && c.name === "status") {
          const r = spawnSync(process.execPath, [bin, "status"], {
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
      if (Date.now() - lastWatch > WATCH_EVERY_MS) {
        lastWatch = Date.now();
        try {
          const found = watch(watched(), watchState, { now: new Date(), openPulls, defaultBranch });
          for (const f of freshFindings(found, watchState)) {
            if (f.wake) console.log(wakeLine(f));
            if (f.telegram) await say(findingHtml(f));
          }
          saveWatchState(dir, watchState);
        } catch (e) {
          console.error(`watchdog: ${(e as Error).message}`);
        }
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
  case "agents": {
    // The agent library (src/agents/library.ts): list | search <words> | show <name> | add <file.md>
    const dirs = libraryDirs(factoryRoot());
    const [sub = "list", ...rest] = args;
    const brief = (a: LibraryAgent) => ({
      name: a.name,
      description: a.description,
      source: a.source,
      trial: a.trial,
    });
    if (sub === "list") {
      out({ agents: listLibrary(dirs).map(brief) });
    } else if (sub === "search") {
      out({ agents: searchLibrary(dirs, rest).map(brief) });
    } else if (sub === "show") {
      const a = rest[0] ? findAgent(dirs, rest[0]) : undefined;
      if (!a) {
        console.error(`usage: factory agents show <name> (not in the library: ${rest[0] ?? "no name"})`);
        process.exit(2);
      }
      out(a);
    } else if (sub === "add") {
      const file = rest[0];
      if (!file || !existsSync(file)) {
        console.error(
          "usage: factory agents add <agent.md> (frontmatter name, description, optional tools and model)",
        );
        process.exit(2);
      }
      try {
        const a = parseAgent(readFileSync(file, "utf8"), "home", file);
        const saved = addAgent(
          dirs,
          { ...a, tools: a.tools?.join(", ") },
          new Date().toISOString().slice(0, 10),
        );
        out({ status: "added", name: a.name, file: saved });
      } catch (e) {
        out({ status: "refused", reason: (e as Error).message });
        process.exit(2);
      }
    } else {
      console.error("usage: factory agents list | search <words> | show <name> | add <agent.md>");
      process.exit(2);
    }
    break;
  }
  case "models": {
    // The model registry (factory/models.yml): every model, or those with one capability.
    const { values } = parseArgs({
      args,
      options: { capability: { type: "string" }, json: { type: "boolean", default: false } },
    });
    const cap = values.capability;
    if (cap !== undefined && !(CAPABILITIES as readonly string[]).includes(cap)) {
      console.error(`--capability must be one of ${CAPABILITIES.join(", ")}`);
      process.exit(2);
    }
    const models = withCapability(loadRegistry(factoryRoot()), cap as Capability | undefined);
    if (values.json) out({ models });
    else if (!models.length) console.log("No models in factory/models.yml" + (cap ? ` for ${cap}` : ""));
    else for (const m of models) console.log(modelLine(m));
    break;
  }
  case "depth": {
    // The check depth per task of a job's plan (docs/check-depth.md): which checks to run and which to skip.
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { json: { type: "boolean", default: false } },
    });
    const job = positionals[0];
    if (!job || !/^[\w.-]+$/.test(job)) {
      console.error(
        "usage: factory depth <job> [--json]   (the job's folder under jobs/ in the home, e.g. 42)",
      );
      process.exit(2);
    }
    const plan = join(homePaths.jobs(home), job, "plan.md");
    if (!existsSync(plan)) {
      console.error(`No plan: ${plan}`);
      process.exit(2);
    }
    const tasks = planDepths(readFileSync(plan, "utf8")).map((t) => ({ ...t, ...checksFor(t.depth) }));
    if (values.json) out({ plan, tasks });
    else if (!tasks.length) console.log(`No task table in ${plan}`);
    else
      for (const t of tasks)
        console.log(
          `Task ${t.task} · ${t.depth}${t.recorded ? "" : " (no depth recorded)"} · run: ${t.run.join(", ")}` +
            (t.skip.length ? ` · skip: ${t.skip.join(", ")}` : ""),
        );
    break;
  }
  case "delegate": {
    // One task to the model routed for its capability (or --task); the input from --input, else stdin.
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        input: { type: "string" },
        image: { type: "string", multiple: true },
        audio: { type: "string", multiple: true },
        out: { type: "string" },
        task: { type: "string" },
        product: { type: "string" },
        "project-data": { type: "boolean", default: false },
        session: { type: "string" },
      },
    });
    const cap = positionals[0];
    if (!cap || !(CAPABILITIES as readonly string[]).includes(cap)) {
      console.error(
        "usage: factory delegate <capability> [--input file|-] [--image file]... [--audio file]... [--out file] [--task t] [--product p] [--project-data] [--session id]" +
          `\n  capabilities: ${CAPABILITIES.join(", ")}`,
      );
      process.exit(2);
    }
    const input = readFileSync(!values.input || values.input === "-" ? 0 : values.input, "utf8");
    try {
      const router = routerFromEnv(factoryRoot(), home);
      const call = { task: values.task, product: values.product, projectData: values["project-data"] };
      const dir = sessionsDir();
      const session = values.session ? openSession(dir, values.session) : undefined;
      const messages: ChatMessage[] = [...(session?.messages ?? []), { role: "user", content: input }];
      const attachments = [...(values.image ?? []), ...(values.audio ?? [])].map((f) => attachFile(f));
      const image = cap === "image_generation";
      const modalities = image ? (["image", "text"] as ("image" | "text")[]) : undefined;
      const r = await router.chat({
        ...call,
        capability: cap as Capability,
        messages,
        attachments,
        modalities,
      });
      if (image) {
        // Images are files with their prompt: in --out, else in the state folder, never in the project by default.
        if (!r.images?.length) throw new Error(`${r.model} returned no image: ${r.text.slice(0, 200)}`);
        const out = values.out ?? join(mediaDir(), `${new Date().toISOString().replace(/[:.]/g, "-")}.png`);
        for (const f of saveImages(r.images, out, input)) console.log(f);
        if (r.text.trim()) console.error(r.text.trim());
      } else if (values.out) writeFileSync(values.out, r.text);
      else process.stdout.write(r.text.endsWith("\n") ? r.text : r.text + "\n");
      console.error(
        `delegate: ${r.model} · ${r.input} in, ${r.output} out, ${r.cacheRead} cached · $${r.costUsd.toFixed(4)}`,
      );
      if (session) {
        const summarize = async (m: ChatMessage[]) =>
          (
            await router.chat({
              ...call,
              capability: "summaries",
              task: "session-summary",
              messages: [{ role: "user", content: summaryPrompt(m) }],
            })
          ).text;
        const next = { ...session, messages: [...messages, { role: "assistant" as const, content: r.text }] };
        // A failed summary keeps the long session: it is shortened on the next call.
        const kept = await compact(next, summarize).catch((e: Error) => {
          console.error(`delegate: session not summarised: ${e.message}`);
          return next;
        });
        saveSession(dir, kept);
      }
    } catch (e) {
      console.error(e instanceof RoutingError ? e.message : `delegate failed: ${(e as Error).message}`);
      process.exit(1);
    }
    break;
  }
  case "status": {
    const routing = loadRouting(factoryRoot());
    const free = freeOnly(routing);
    const b = routing.budgets;
    console.log(
      `Model routing: free-only ${free.on ? "ON" : "off"} (${free.from})` +
        ` · daily caps: $${b?.model_daily_usd ?? "none"} per paid model, $${b?.product_daily_usd ?? "none"} per product`,
    );
    const spent = Object.entries(spentToday(modelUsageLog()).models);
    console.log(
      spent.length
        ? `Spent today (UTC): ${spent.map(([m, usd]) => `${m} $${usd.toFixed(2)}`).join(", ")}`
        : "Spent today (UTC): nothing",
    );
  }
  // falls through: the projects follow
  case "projects": {
    const file = register();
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
        jobs: jobStats(p),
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
        : "no factory home";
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
        if (tg && classify(loadHomePolicy(home), event).class !== "never")
          pending.push(notifyOwner(tg, event, text, projectRepo()));
      },
      now: () => new Date(),
    });
    await Promise.allSettled(pending);
    out(result);
    process.exit(result.status === "failed" ? 1 : 0);
    break;
  }
  case "selfcheck": {
    requireHome();
    let report;
    try {
      report = selfcheck(root, loadSelfcheck(home));
    } catch (e) {
      console.error((e as Error).message);
      process.exit(2);
    }
    out({
      status: report.status,
      caught: report.caught,
      escaped: report.results.filter((r) => !r.caught).map((r) => ({ id: r.id, file: r.file, why: r.why })),
      baselineMs: report.baseline.ms,
    });
    process.exit(report.escaped.length ? 8 : 0);
    break;
  }
  case "audit": {
    requireHome();
    if (args.includes("--skip")) {
      skipAudit(homePaths.audit(home), today());
      out({ status: "skipped" });
      break;
    }
    const selfcheckResult = (): CheckResult => {
      try {
        const r = selfcheck(root, loadSelfcheck(home));
        const total = r.results.length;
        return {
          id: "selfcheck",
          area: "tests",
          status: r.escaped.length ? "fail" : "pass",
          detail: `${r.caught.length}/${total} planted defects caught${r.escaped.length ? `; escaped: ${r.escaped.join(", ")}` : ""}`,
        };
      } catch (e) {
        return { id: "selfcheck", area: "tests", status: "fail", detail: (e as Error).message };
      }
    };
    const dir = join(homePaths.audit(home), new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19));
    const report = runChecks(root, {
      repo: projectRepo(),
      selfcheck: existsSync(selfcheckFile(home)) ? selfcheckResult : undefined,
    });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "checks.json"), JSON.stringify(report, null, 2) + "\n");
    const summary = { dir, commit: report.commit, ...checksSummary(report.checks) };
    if (args.includes("--no-review")) {
      out({ status: "checked", ...summary });
      break;
    }
    const budgetFlag = args.indexOf("--budget");
    const rev = review(report, {
      ...gitTree(root, report.commit),
      budgetTokens: budgetFlag >= 0 ? Number(args[budgetFlag + 1]) : undefined,
      // Outside the project, so its own CLAUDE.md is not loaded: the model reads only the prompt.
      claude: (a) =>
        spawnSync("claude", a, { cwd: tmpdir(), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout ?? "",
    });
    writeFileSync(join(dir, "review.json"), JSON.stringify(rev, null, 2) + "\n");
    if (!rev.ok) {
      out({ status: "review_failed", ...summary, error: rev.error, budget: rev.budget });
      process.exit(1);
    }
    const ranked = rank(checkFindings(report.checks), rev.findings);
    writeFileSync(join(dir, "findings.json"), JSON.stringify(ranked, null, 2) + "\n");
    const used = `${rev.budget.inputTokens} input and ${rev.budget.outputTokens} output tokens of a ${rev.budget.tokens}-token budget, ${rev.budget.costUsd.toFixed(2)} USD`;
    writeFileSync(join(dir, "report.md"), renderReport(ranked, { commit: report.commit, budget: used }));
    const reported = {
      ...summary,
      report: join(dir, "report.md"),
      findings: ranked.length,
      budget: rev.budget,
    };
    if (args.includes("--no-card")) {
      out({ status: "reported", ...reported });
      break;
    }
    const tgConfig = telegramConfigFromEnv();
    if (!tgConfig) {
      // The session asks instead and records the pick with `audit-pick`.
      out({ status: "not_configured", ...reported });
      process.exit(3);
    }
    const tg = tgClient(tgConfig);
    const policy = loadHomePolicy(home);
    const pick = await pickFindings(dir, {
      ask: (card) =>
        askOwner(tg, card, {
          timeoutMinutes: classify(policy, card.event).timeoutMinutes,
          repo: projectRepo(),
        }),
      log: (card, r) => logDecision(home, card, r, "telegram"),
      createIssue: createProjectIssue,
    });
    out({ ...reported, ...pick });
    process.exit(pick.status === "paused" ? 5 : 0);
    break;
  }
  case "audit-pick": {
    // The owner's pick given in the session: numbers from report.md, `all` or `none`.
    requireHome();
    const dir = latestAudit(homePaths.audit(home));
    if (!dir || !existsSync(join(dir, "findings.json")) || !args.length) {
      console.error(
        "usage: factory audit-pick <numbers|all|none>  (after `factory audit`; numbers from report.md)",
      );
      process.exit(2);
    }
    out({ dir, ...applyPick(dir, parseNumbers(args.join(" "), readFindings(dir)), createProjectIssue) });
    break;
  }
  case "acceptance": {
    const flag = (name: string) => {
      const i = args.indexOf(name);
      return i >= 0 ? args[i + 1] : undefined;
    };
    const ref = flag("--ref") ?? "HEAD";
    const base = flag("--base") ?? "main";
    const all = args.includes("--all");
    const dir = holdoutDir(projectName(root, register()));
    let report;
    try {
      const cfg = loadAcceptance(dir);
      report = runAcceptance(root, dir, cfg, { ref, changed: all ? [] : changedFiles(root, base, ref), all });
    } catch (e) {
      console.error((e as Error).message);
      process.exit(2);
    }
    out(report);
    process.exit(report.status === "fail" ? 9 : 0);
    break;
  }
  case "schedule": {
    const action = args[0] ?? "status";
    const logDir = join(homedir(), ".local", "state", "ai-factory", "weekly");
    const schedule = {
      node: process.execPath,
      cli: cliPath(),
      project: factoryRoot(),
      path: process.env.PATH ?? "/usr/bin:/bin",
      logDir,
    };
    const plist = join(homedir(), "Library", "LaunchAgents", `${WEEKLY_LABEL}.plist`);
    const domain = `gui/${process.getuid?.() ?? 0}`;
    const warning = protectedFolderWarning(schedule.project, homedir(), schedule.node, process.platform);
    if (warning && action !== "remove") console.error(`warning: ${warning}`);
    const launchctl = (...a: string[]) => spawnSync("launchctl", a, { encoding: "utf8" });
    if (process.platform !== "darwin") {
      console.log(`Add this line with \`crontab -e\`:\n${weeklyCron(schedule)}`);
      break;
    }
    if (action === "install") {
      mkdirSync(logDir, { recursive: true });
      mkdirSync(dirname(plist), { recursive: true });
      writeFileSync(plist, weeklyPlist(schedule));
      launchctl("bootout", `${domain}/${WEEKLY_LABEL}`);
      const r = launchctl("bootstrap", domain, plist);
      if (r.status !== 0) {
        console.error(`launchctl bootstrap failed: ${r.stderr.trim()}`);
        process.exit(1);
      }
      out({
        status: "installed",
        plist,
        log: join(logDir, "weekly.log"),
        when: "Mondays 07:00 local time",
        warning,
      });
    } else if (action === "remove") {
      launchctl("bootout", `${domain}/${WEEKLY_LABEL}`);
      rmSync(plist, { force: true });
      out({ status: "removed" });
    } else {
      const loaded = launchctl("print", `${domain}/${WEEKLY_LABEL}`).status === 0;
      out({
        status: loaded ? "installed" : "not_installed",
        plist,
        log: join(logDir, "weekly.log"),
        warning,
      });
    }
    break;
  }
  case "preview": {
    // A local preview of the built app (docs/previews.md): starting it is a deploy, so the owner approves it first.
    requireHome();
    const cfg = loadActivation(home, "activation.yml").preview;
    if (!cfg) {
      console.error(
        `No preview configured: add preview: { start, url, stop } to ${homePaths.activation(home)}`,
      );
      process.exit(2);
    }
    if (args.includes("--stop")) {
      out({ stopped: stopPreview(root, home, cfg) });
      break;
    }
    const running = currentPreview(home);
    if (running) {
      out({ status: "running", url: running.url });
      break;
    }
    const card = CardSchema.parse({
      event: "deploy",
      title: `Start a local preview of ${basename(root)}?`,
      context: `Runs \`${cfg.start}\` in the project folder on this machine and serves ${cfg.url} until you stop it (preview --stop).`,
      options: [{ label: "Start it" }, { label: "Not now" }],
      recommended: 0,
    });
    const c = classify(loadHomePolicy(home), card.event);
    const result = await askOwner(client(), card, { timeoutMinutes: c.timeoutMinutes, repo: projectRepo() });
    logDecision(home, card, result, "telegram");
    if (result.status !== "answered" || result.index !== 0) {
      out({ status: "not_started", answer: result.status === "answered" ? result.option : result.status });
      process.exit(5);
    }
    const state = startPreview(root, home, cfg);
    out({ status: "started", url: state.url, log: state.log });
    break;
  }
  case "db": {
    // The state database: `migrate` imports the homes' files, `summary` is the cross-project view, `backup <file>`.
    const action = args[0] ?? "summary";
    if (action === "migrate") out({ db: stateDb(), imported: syncState() });
    else if (action === "summary") out(summary(openState(stateDb())));
    else if (action === "backup" && args[1]) {
      backupState(openState(stateDb()), resolve(args[1]));
      out({ status: "backed_up", to: resolve(args[1]) });
    } else {
      console.error("usage: factory db migrate | summary | backup <file>");
      process.exit(2);
    }
    break;
  }
  case "queue": {
    // The job queue in the state database: `add <issue> [--priority n]` for this project, `list`, `simulate`.
    const action = args[0] ?? "list";
    if (action === "add") {
      const issue = Number(args[1]);
      const pi = args.indexOf("--priority");
      const priority = pi >= 0 ? Number(args[pi + 1]) : 0;
      const repo = projectRepo();
      if (!Number.isInteger(issue) || issue <= 0 || !Number.isInteger(priority) || !repo) {
        console.error(
          repo
            ? "usage: factory queue add <issue> [--priority n]"
            : `${root} has no GitHub remote: jobs need a repository`,
        );
        process.exit(2);
      }
      const id = enqueue(
        openState(stateDb()),
        { project: projectName(root, register()), repo, issue, priority },
        new Date(),
      );
      out({ status: "queued", id, issue, priority });
    } else if (action === "list") out(listQueue(openState(stateDb())));
    else if (action === "simulate")
      console.log(simulationReport({ products: 100, busyProducts: 10, seed: 42 }, [2, 4, 8, 16]));
    else {
      console.error("usage: factory queue add <issue> [--priority n] | list | simulate");
      process.exit(2);
    }
    break;
  }
  case "worker": {
    // Runs queued jobs in containers, one at a time: `--once` runs at most one, `--image <tag>` picks the image,
    // `--host <user@server>` runs them on a server over SSH (docs/ssh-worker.md).
    const flag = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
    const host = flag("--host");
    const backend = host
      ? sshBackend({
          host,
          remoteDir: flag("--remote-dir") ?? "/srv/ai-factory",
          envFile: flag("--env-file") ?? "/etc/ai-factory/job.env",
        })
      : localBackend();
    const name = `${hostname()}-${process.pid}`;
    for (;;) {
      const db = openState(stateDb());
      const r = workOne(db, backend, {
        worker: name,
        homeOf: (p) => join(homesBase(), p),
        factoryRoot: factoryRoot(),
        guardsBase: join(dirname(stateDb()), "guards"),
        image: flag("--image"),
      });
      db.close();
      if (r) {
        out({ id: r.job.id, project: r.job.project, issue: r.job.issue, status: r.status, exit: r.exitCode });
        syncState();
      }
      if (args.includes("--once")) break;
      if (!r) await new Promise((res) => setTimeout(res, 30_000));
    }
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
      "usage: factory [--project <path>] decide <card.json> | log-decision <card.json> <result> | notify <event> <text> | usage-check <usage.jsonl> | run-issue <n> | coach [--days 7] [--dry-run] | garden [--dry-run] | permission | init | migrate-out | home | lead-prompt | telegram-whoami | kickoff [--list] | audit [--no-review] [--no-card] [--skip] | audit-pick <numbers|all|none> | kickoff-answer <id> <answer> | listen | inbox-ack <id> | models [--capability c] | delegate <capability> [--input f] [--image f] [--audio f] [--out f] | projects [add|set] | db migrate|summary|backup <file> | queue add <issue> [--priority n]|list|simulate | worker [--once] [--image tag] [--host h --remote-dir d --env-file f]",
    );
    process.exit(2);
}
