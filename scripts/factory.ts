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
//   npm run factory -- wait-job <n> [--stop]  beside a job that waits for a usage reset: starts it again then (run-issue
//                                             starts this itself); --stop: the job does not go on
//   npm run factory -- coach [--days 7] [--dry-run]  weekly Agent Coach: failures → PRs (never merged) + digest
//   npm run factory -- garden [--dry-run]     weekly Context Gardener: stale/duplicate/ablated context → one PR + digest
//   npm run factory -- selfcheck              do the project's checks catch planted defects? (selfcheck.yml in the home);
//                                             exit 0 all caught, 8 when one escapes
//   npm run factory -- audit [--no-review] [--no-card] [--budget tokens]  intake audit of an existing repository:
//                                             checks without a model on a fresh clone, a model review of a sample
//                                             (claude -p, no tools), a ranked report in audit/<time>/ in the home,
//                                             then a card: the picked findings become issues. Exit 3 no Telegram,
//                                             5 paused
//   npm run factory -- audit-pick <numbers|all|none> [--publish-security]  the owner's pick given in
//                                             the session; security findings stay out of public issues without the flag
//   npm run factory -- audit --skip           the owner skips the audit of existing code; jobs may start
//   npm run factory -- acceptance [--ref r] [--base b] [--all]   hidden scenarios touched by r (default HEAD) since
//                                             b (default main); exit 0 pass or none, 9 fail
//   npm run factory -- schedule [install|remove|status]  weekly Coach + Gardener on this machine: `work` and
//                                             `lead-prompt` start them in the background when the last run is a week old
//   npm run factory -- telegram off|on|status    switch Telegram off (the setup stays) or on again
//   npm run factory -- telegram-whoami        show the user IDs that recently wrote to the bot
//   npm run factory -- kickoff [--list]       settle the project's formalities with the owner (Telegram); --list only prints the open ones
//   npm run factory -- kickoff-answer <id> <answer>  record one kickoff answer given in the session
//   npm run factory -- listen                 Telegram hub: owner messages → prompts (stdout), /usage, /status, /jobs,
//                                             alerts, watchdog every 5 min (WAKE lines on stdout)
//   npm run factory -- session-listen         started by the plugin with every session: hands it the owner's Telegram
//                                             prompts while it is the newest one open, and starts the hub if none runs
//   npm run factory -- cleanup                removes what helpers of an interactive job left (worktrees, branches,
//                                             containers) when nothing would be lost; names the rest
//   npm run factory -- inbox-ack <id>         mark a Telegram prompt as picked up by the session
//   npm run factory -- agents [list|search <words>|show <name>|add <agent.md>]  the agent library (never deletes)
//   npm run factory -- models [--capability c] [--json]  the model registry (factory/models.yml)
//   npm run factory -- depth <job> [--json]   per task of the job's plan.md: its check depth and the checks to
//                                             run and to skip (docs/check-depth.md)
//   npm run factory -- gate <job> <task> [--dir d]  the project's fast checks on the task's committed work, before its
//                                             review; result in the job's folder. Exit 9 when red
//   npm run factory -- merge <pr> [--job j --task t] [--dry-run]  merges only with green CI, a review of exactly this
//                                             change and the owner's yes where it is needed. Exit 9 when refused
//   npm run factory -- move-out <file.tgz>    packs the project's home to go on in another place (cloud, computer); the
//                                             factory starts nothing for it here until it comes back (exit 6)
//   npm run factory -- move-in <file.tgz> [--replace]  puts it in place there; what it replaces is kept aside
//   npm run factory -- work [numbers] [--json]  the open issues in order: resume, start, wait (owner) or skip
//   npm run factory -- findings [note|publish|drop]  what keeps coming back in the factory itself, as an issue in its repository
//   npm run factory -- cost [job] [--json]    time and list-price cost of the helpers, per job or of one job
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
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { askOwner, askOwnerBatch, notifyOwner } from "../src/decisions/ask.js";

import { CardSchema, ResultSchema, type Card } from "../src/decisions/card.js";
import { logDecision } from "../src/decisions/log.js";
import {
  classify,
  type DecisionPolicy,
  loadDecisionPolicy,
  loadHomePolicy,
  policyDir,
  TECHNICAL_EVENTS,
} from "../src/decisions/policy.js";
import { alertOwner } from "../src/telegram/alert.js";
import {
  isCloudSession,
  telegram,
  telegramConfigFromEnv,
  type TelegramConfig,
} from "../src/telegram/client.js";
import { cleanupHelpers } from "../src/jobs/cleanup.js";
import { headlessProblem } from "../src/jobs/cloud.js";
import { attributionOff, setupSteps, workingRules } from "../src/jobs/rules.js";
import {
  abandoned,
  claimIssue,
  clearWaiting,
  dropClaim,
  readWaiting,
  runningJob,
  waitForJob,
  writeWaiting,
} from "../src/jobs/waiting.js";
import { dockerCompose } from "../src/jobs/hygiene.js";
import { ciRule } from "../src/audit/ci.js";
import { runSession } from "../src/telegram/session.js";
import {
  SwitchedOffError,
  switchedOff,
  switchTelegram,
  telegramOff,
  untilSwitchedOff,
} from "../src/telegram/switch.js";
import { ackInbox, ensureSpool, hubAlive, spoolDir, spoolGetUpdates } from "../src/telegram/hub.js";
import { findCacheBreaks, type CallUsage } from "../src/usage/stream.js";
import { loadSelfcheck, selfcheck } from "../src/selfcheck/selfcheck.js";

import {
  applyPick,
  auditDone,
  hasExistingCode,
  skipAudit,
  latestAudit,
  parseNumbers,
  pickCard,
  pickFindings,
  readFindings,
  type Visibility,
} from "../src/audit/report.js";
import { changedFiles, holdoutDir, loadAcceptance, runAcceptance } from "../src/acceptance/acceptance.js";

import {
  claimWeeklyRun,
  REPORTED_FAILURE,
  setWeeklyCheckout,
  weeklyCommand,
  weeklyDir,
  weeklyLog,
  weeklyState,
} from "../src/schedule/weekly.js";
import {
  closeQuestion,
  openQuestion,
  readJobs,
  readQuestions,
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
import { routerFromEnv, RoutingError, spentToday, voiceOn } from "../src/models/router.js";

import { runListen } from "../src/telegram/listen.js";
import { runAudit } from "../src/audit/run.js";
import { overviewText, projectRows } from "../src/projects/overview.js";
import { decideBatch, decideItself, OWNER_NEEDED_HINT } from "../src/decisions/decide.js";
import { acceptJob, systemJobDeps, type Acceptance, type RunIssueContext } from "../src/jobs/run-issue.js";
import { type ChatMessage, modelUsageLog } from "../src/models/gateway.js";
import { compact, openSession, saveSession, sessionsDir, summaryPrompt } from "../src/models/session.js";
import { currentPreview, startPreview, stopPreview } from "../src/preview/preview.js";
import { FACTORY_VERSION, newerInstalled } from "../src/version.js";
import { jobExitCode, pauseMarker, runJob, trustedAuthor } from "../src/jobs/job.js";
import {
  mergeArgs,
  newestRuns,
  protectionBlocker,
  type RestCheckRun,
  type RestPull,
  type RestStatus,
  type RestWorkflowRun,
  toOpenPull,
  toPullRequest,
} from "../src/github/rest.js";
import { type OpenIssue, planWork } from "../src/jobs/work.js";
import { hasTranscripts, NO_CLOUD_COSTS, readHelperCosts, renderCosts } from "../src/usage/job-cost.js";
import { newestReview } from "../src/jobs/confirm.js";
import { checksFor, EFFORT_RULES, planDepths, REVIEW_MODEL } from "../src/jobs/depth.js";
import {
  gateCommands,
  type GateReport,
  mergeBlockers,
  ownerApprovedMerge,
  renderGate,
  runChecks as runGateChecks,
  watchFiles,
} from "../src/jobs/gate.js";

import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { answerPermission } from "../src/decisions/bridge.js";
import type { PermissionRequest } from "../src/decisions/permission.js";
import { factorySource, initProject, migrateOut, setAgent } from "../src/plugin/init.js";
import { followDefaults } from "../src/kickoff/defaults.js";
import { detectHost, hostModel } from "../src/runtimes/index.js";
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
  storageProblem,
} from "../src/projects/home.js";
import { movedAway, moveIn, moveOut, runningHelpers } from "../src/projects/move.js";
import { backupState, importHome, openState, summary } from "../src/state/db.js";
import { dropQueued, enqueue, listQueue, removeJob, type ListedJob } from "../src/queue/queue.js";
import { simulationReport } from "../src/queue/simulate.js";
import { localBackend, sshBackend } from "../src/workers/backend.js";
import { containerName, workerLives, workerName, workOne } from "../src/workers/worker.js";
import {
  applyAnswer,
  loadQuestions,
  openQuestions,
  readAnswers,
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
  useFailures,
  type WorkflowRun,
} from "../src/learning/failures.js";
import {
  addNote,
  approvalCode,
  dueFindings,
  FACTORY_REPO,
  type Finding,
  FINDING_LABEL,
  isBug,
  issueBody,
  type KnownIssue,
  leftThisWeek,
  madeThisWeek,
  MAX_PER_WEEK,
  markHandled,
  ownNotes,
  privateDetails,
  reported,
} from "../src/learning/friction.js";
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
import { githubProblem, missingRequirements, NO_REMOTE } from "../src/plugin/requirements.js";

// An expected failure is one sentence; only a bug (TypeError and the like) shows its stack in the bundled code.
process.on("uncaughtException", (e) => {
  if (e instanceof SwitchedOffError) {
    // Switched off while a card waited: the session asks instead.
    out({ status: "not_configured", hint: SWITCHED_OFF });
    process.exit(3);
  }
  console.error(e?.constructor === Error ? `factory: ${e.message}` : e);
  if (e instanceof Error && isBug(e) && command) addNote(home, { kind: "command_crashed", what: command });
  process.exit(1);
});

const envFile = join(homedir(), ".config", "ai-factory", ".env");
const offInShell = telegramOff();
if (existsSync(envFile)) process.loadEnvFile(envFile);
// The file never overrides a variable that is set already, but off counts wherever it is said.
if (switchedOff()) process.env.FACTORY_TELEGRAM = "off";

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
const register = () => registerFile();
/** The project's factory home: config, notes, runs, state and decision log, outside the project. */
const home = factoryHome(root, register());

// A project works in one place at a time (src/projects/move.ts): once it left, everything stops here that is not listed.
const WITHOUT_PROJECT = new Set(
  "move-in move-out home status projects cost depth usage-check permission cleanup listen inbox-ack telegram telegram-whoami agents models delegate schedule db worker".split(
    " ",
  ),
);
if (command && !WITHOUT_PROJECT.has(command)) {
  const away = movedAway(home);
  if (away) {
    // The session's Claude reads the first one instead of its instructions; the second one runs unasked in every session.
    if (command === "lead-prompt") console.log(`STOP: ${away} Tell the owner this and start nothing.`);
    else if (command !== "session-listen") console.error(away);
    process.exit(command === "lead-prompt" || command === "session-listen" ? 0 : 6);
  }
}

// Before anything is written into a home that the end of this cloud session would delete.
const storage = storageProblem(home, isCloudSession() && !process.env.FACTORY_HEADLESS);
if (storage.stop && (command === "init" || command === "lead-prompt")) {
  if (command === "lead-prompt") console.log(`STOP: ${storage.stop} Tell the owner this and start nothing.`);
  else console.error(storage.stop);
  process.exit(command === "lead-prompt" ? 0 : 6);
}

if (command === "work" || command === "lead-prompt") {
  const newer = newerInstalled(factoryRoot());
  if (newer)
    console.error(
      `Note: this session runs version ${FACTORY_VERSION}, ${newer} is installed. Tell the owner once: restart the session (/exit, then claude --continue) to use it.`,
    );
  if (!process.env.FACTORY_HEADLESS) startWeeklyRun();
}
// Jobs that wait for a usage reset lost their process, e.g. in a restart of the computer.
if (/^(work|lead-prompt|session-listen|listen)$/.test(command ?? "") && !process.env.FACTORY_HEADLESS)
  for (const h of existsSync(homesBase()) ? readdirSync(homesBase()) : []) startWaiting(join(homesBase(), h));

/** The home's config, or a clear stop when `factory init` has not run for this project. */
function requireHome(): string {
  if (!existsSync(homePaths.activation(home))) {
    console.error(`No factory home for ${root} (${home}). Run: factory init --project ${root}`);
    process.exit(2);
  }
  return home;
}

/** The owner's answers for every project (src/kickoff/defaults.ts); a job never changes its own settings. */
const ownerDefaults = () => (process.env.FACTORY_HEADLESS ? undefined : process.env.FACTORY_OWNER_DEFAULTS);

/** requireHome, on the factory's newest defaults; a running job never changes its own settings. */
function currentHome(): string {
  const h = requireHome();
  if (process.env.FACTORY_HEADLESS) return h;
  const { updated, notes } = followDefaults(cliFactoryDir(), h, ownerDefaults(), today());
  if (updated.length) console.error(`Settings updated to the newest defaults: ${updated.join("; ")}`);
  for (const note of notes) console.error(note);
  return h;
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

const SWITCHED_OFF = "Telegram is switched off: ask the owner in this session";

/** A Telegram client; while the hub runs, updates come from its spool (a bot allows only one poller). */
function tgClient(cfg: TelegramConfig) {
  const tg = telegram(cfg);
  const dir = spoolDir();
  return untilSwitchedOff(hubAlive(dir, new Date()) ? { ...tg, getUpdates: spoolGetUpdates(dir) } : tg);
}

const today = () => new Date().toISOString().slice(0, 10);

/** What to do about a failed gh call: the missing tool or login first, else what gh said. */
const ghError = (what: string, r: { stderr: string | null }) =>
  new Error(githubProblem() ?? `${what} failed: ${r.stderr?.trim()}`);

function ghApi(...a: string[]): string {
  const r = spawnSync("gh", ["api", ...a], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw ghError(`gh api ${a[0]}`, r);
  return r.stdout;
}

/** Every item of a REST list, all pages. */
const ghPages = <T>(path: string): T[] =>
  (
    JSON.parse(
      ghApi("--paginate", "--slurp", `${path}${path.includes("?") ? "&" : "?"}per_page=100`),
    ) as T[][]
  ).flat();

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

/** Starts the Coach and Gardener in the background when a week has passed (src/schedule/weekly.ts). */
function startWeeklyRun(): void {
  const dir = weeklyDir();
  const { checkout, missing } = weeklyState(dir, new Date());
  // The week stays open for the place where that project is now.
  if (checkout && movedAway(factoryHome(checkout, register(), { ...process.env, FACTORY_HOME: undefined })))
    return;
  if (missing)
    console.error(
      "Note: the weekly Coach cannot run, its checkout is gone. Tell the owner: factory schedule status",
    );
  const run = claimWeeklyRun(dir, new Date());
  if (!run) return;
  // This session's project and home are not the run's.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => !/^(FACTORY_(HOME|CLI|POLICY_ROOT|PINNED_HOOKS)|CLAUDE_PROJECT_DIR)$/.test(k),
    ),
  );
  const log = openSync(weeklyLog(dir), "a", 0o600);
  spawn("/bin/sh", ["-c", weeklyCommand(process.execPath, run.checkout, run.days, weeklyLog(dir))], {
    cwd: run.checkout,
    env,
    detached: true,
    stdio: ["ignore", log, log],
  }).unref();
  closeSync(log);
}

/** Takes a job that waits for a usage reset out of the queue; false when it is not there. */
function leaveQueue(issue: number, status: string): boolean {
  const id = readWaiting(home, issue)?.queue;
  return id !== undefined && dropQueued(openState(stateDb()), id, status, new Date());
}

/** This project's jobs in the queue or with a worker. */
function listedJobs(): ListedJob[] {
  if (!existsSync(stateDb())) return [];
  const project = projectName(root, register());
  return listQueue(openState(stateDb())).filter((j) => j.project === project);
}

/** What to do about a job whose worker does not come to its end. */
const stuckHint = (job: ListedJob) =>
  `Job #${job.issue} is with worker ${job.worker}. If that one was stopped, start it again the same way (factory worker): it brings the job to its end. If it cannot come back, e.g. on another computer: factory queue remove ${job.issue}. ${mayRun(job)}`;

const mayRun = (job: ListedJob) =>
  `Its container may run still; to end it, where it runs: docker rm --force ${containerName(job)}`;

/** A worker has the issue, also when it was stopped: its container may run still, and the next worker takes it over. */
function withWorker(issue: number): boolean {
  const job = listedJobs().find((j) => j.issue === issue && j.status === "running");
  if (job) console.error(stuckHint(job));
  return job !== undefined;
}

/** Starts a waiting process for each job in this home that waits for a usage reset and has none. */
function startWaiting(of: string): void {
  if (headlessProblem() || movedAway(of)) return;
  for (const job of abandoned(of, new Date())) {
    const log = openSync(join(homePaths.state(of), "waiting", `${job.issue}.log`), "a", 0o600);
    spawn(process.execPath, [cliPath(), "--project", job.root, "wait-job", String(job.issue)], {
      cwd: homePaths.state(of),
      env: { ...process.env, FACTORY_HOME: of, CLAUDE_PROJECT_DIR: undefined },
      detached: true,
      stdio: ["ignore", log, log],
    }).unref();
    closeSync(log);
  }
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
    ...useFailures(openFindings()),
  ];
}

interface FindingIssue {
  number: number;
  title: string;
  html_url: string;
  body: string | null;
}
/** The open issues in the factory's repository that report a finding. */
const openFindings = () =>
  ghPages<FindingIssue>(`repos/${FACTORY_REPO}/issues?state=open&labels=${FINDING_LABEL}`);

/** Everything that would tell which project a text is about: names of projects and repositories on this machine. */
function privateNames(): string[] {
  const entries = [
    ...readRegisterEntries(register()),
    { name: projectName(root, register()), repo: projectRepo() },
  ];
  const homes = existsSync(homesBase()) ? readdirSync(homesBase()) : [];
  return [
    ...entries.flatMap((e) => [e.name, ...(e.repo?.split("/") ?? [])]),
    ...homes,
    basename(root),
    basename(homedir()),
  ];
}

/** The repository's closed issue numbers; empty when GitHub cannot be read (the status check then finds nothing). */
function closedIssues(): Set<number> {
  try {
    const issues = ghPages<{ number: number }>(`repos/${projectRepo()}/issues?state=closed`);
    return new Set(issues.map((i) => i.number));
  } catch {
    return new Set();
  }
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

/** In a cloud session: tells the owner on Telegram that these questions wait for them here (nothing elsewhere). */
const alertHere = (cards: Card[]) =>
  cards.length ? alertOwner(projectName(root, register()), cards, projectRepo()) : {};

/** Telegram for a question; without it (or in a cloud session, which only alerts) the session asks: exit code 3. */
function client(...cards: Card[]) {
  const cfg = telegramConfigFromEnv();
  if (!cfg) {
    out({
      status: "not_configured",
      ...alertHere(cards),
      hint: telegramOff()
        ? SWITCHED_OFF
        : isCloudSession()
          ? "Ask the owner in this session"
          : "Set FACTORY_TELEGRAM_BOT_TOKEN and FACTORY_TELEGRAM_OWNER_ID (docs/telegram.md)",
    });
    process.exit(3);
  }
  return tgClient(cfg);
}

/** Nobody can answer a headless run without Telegram: marked, so its job reports `paused`, not `done`. */
function markPaused(...cards: Card[]) {
  if (process.env.FACTORY_HEADLESS !== "1") return;
  const reason = `Decision needs the owner and Telegram is not configured: ${cards.map((c) => c.title).join("; ")}`;
  mkdirSync(dirname(pauseMarker(home)), { recursive: true });
  writeFileSync(pauseMarker(home), JSON.stringify({ reason }) + "\n");
}

/** A new issue in the project's GitHub repository; returns its URL. */
function createProjectIssue(title: string, body: string): string {
  const repo = projectRepo();
  if (!repo) throw new Error(NO_REMOTE);
  const issue = ghApi(`repos/${repo}/issues`, "-f", `title=${title}`, "-f", `body=${body}`);
  return (JSON.parse(issue) as { html_url: string }).html_url;
}

/** Who can read the project's issues, asked from GitHub. */
function repoVisibility(): Visibility {
  const repo = projectRepo();
  if (!repo) return "unknown";
  try {
    const { visibility } = JSON.parse(ghApi(`repos/${repo}`)) as { visibility?: string };
    return visibility === "public" || visibility === "private" ? visibility : "unknown";
  } catch {
    return "unknown";
  }
}

function existingCode(): boolean {
  const tracked = spawnSync("git", ["-C", root, "ls-files"], { encoding: "utf8" }).stdout ?? "";
  return hasExistingCode(tracked.split("\n").filter(Boolean));
}

/** Existing code and no finished or skipped audit: the audit runs before the first headless job. */
function auditPending(): boolean {
  return existingCode() && !auditDone(homePaths.audit(home));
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

/** Job folders and task numbers become file names. */
const JOB_NAME = /^\w[\w.-]*$/;

function gitIn(dir: string, ...a: string[]): string | undefined {
  const r = spawnSync("git", ["-C", dir, ...a], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.trim() : undefined;
}

function defaultBranch(): string {
  return (
    gitIn(root, "symbolic-ref", "--short", "refs/remotes/origin/HEAD")?.replace(/^origin\//, "") ?? "main"
  );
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
      if (!telegramConfigFromEnv()) markPaused(...cards);
      // Before the question is opened: without Telegram this ends the command.
      const tg = client(...cards);
      out(
        await decideBatch(home, cards, classes, (cs, timeoutMinutes) =>
          askOwnerBatch(tg, cs, { timeoutMinutes, repo: projectRepo() }),
        ).catch((e: unknown) => {
          if (e instanceof SwitchedOffError) markPaused(...cards);
          throw e;
        }),
      );
      break;
    }
    const card = CardSchema.parse(JSON.parse(readFileSync(args[0] ?? "/dev/stdin", "utf8")));
    requireHome();
    const policy = loadHomePolicy(home);
    const c = classify(policy, card.event);
    const technical = c.class !== "ask" && TECHNICAL_EVENTS.includes(card.event);
    if (technical && card.owner_needed === undefined) {
      console.error(OWNER_NEEDED_HINT);
      process.exit(2);
    }
    if (technical) {
      const job = args[0] ? basename(dirname(resolve(args[0]))) : "unknown";
      const own = decideItself(home, card, job, new Date());
      if (own) {
        // The note is a courtesy: without Telegram the decision still stands.
        if (c.class === "fyi" && telegramConfigFromEnv())
          await notifyOwner(
            client(),
            card.event,
            `Decided myself: ${card.title} → ${own.option}`,
            projectRepo(),
          ).catch((e: unknown) => console.error(`note not sent: ${String(e)}`));
        out(own);
        break;
      }
    } else if (c.class !== "ask") {
      out({ status: "not_needed", class: c.class, event: card.event });
      break;
    }
    if (!telegramConfigFromEnv()) markPaused(card);
    for (const ex of card.examples ?? []) readProjectImage(ex.image); // refuse before anything is sent
    // While the card waits, the watchdog knows the job waits for the owner (not stuck) and reminds after 1 h.
    const tg = client(card);
    const question = openQuestion(home, card.title, new Date());
    let result;
    try {
      result = await askOwner(tg, card, {
        timeoutMinutes: c.timeoutMinutes || policy.defaults.timeout_minutes,
        repo: projectRepo(),
        readImage: readProjectImage,
      });
    } catch (e) {
      if (e instanceof SwitchedOffError) markPaused(card);
      throw e;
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
    if (isCloudSession()) {
      // Only questions for the owner go to Telegram from there.
      out({ status: "skipped", class: c.class, hint: "Say it in this session" });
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
    const refused = headlessProblem();
    if (refused) {
      console.error(refused);
      out({ issue: n, status: "refused_cloud" });
      process.exit(1);
    }
    currentHome();
    // Set in a worker's container: the worker holds the claim and starts the job again after a usage reset.
    const queueJob = Number(process.env.FACTORY_QUEUE_JOB) || undefined;
    // Before anything slow: the wait for a usage reset and the owner may start the same job at once.
    if (!queueJob && !claimIssue(home, n)) {
      console.error(`Job #${n} not started: it is running already.`);
      out({ issue: n, status: "already_running" });
      process.exit(1);
    }
    if (!queueJob && withWorker(n)) {
      out({ issue: n, status: "already_running" });
      process.exit(1);
    }
    // No job before the owner has settled the project's formalities (kickoff.md in the home). Only the owner hears
    // about it: nothing is posted to the project (lesson 42).
    // On existing code the audit comes first too: finished (the owner picked) or skipped.
    const openKickoff = openQuestions(home, loadQuestions(home, cliFactoryDir())).map((q) => q.id);
    const needsAudit = !openKickoff.length && auditPending();
    if (openKickoff.length || needsAudit) {
      if (!queueJob) leaveQueue(n, "stopped");
      clearWaiting(home, n); // the owner starts it again after the kickoff: no message every half hour
      const text = needsAudit
        ? `Job #${n} not started: the audit of the existing code has not finished. Run \`factory audit --project ${root}\` (or \`audit --skip\`), then start the job again.`
        : `Job #${n} not started: the kickoff is not complete (open: ${openKickoff.join(", ")}). Run \`factory kickoff --project ${root}\`, then start the job again.`;
      const cfg = telegramConfigFromEnv();
      if (cfg) await notifyOwner(tgClient(cfg), "job_stopped", text, projectRepo()).catch(() => undefined);
      console.error(text);
      out({ issue: n, status: needsAudit ? "needs_audit" : "needs_kickoff", open: openKickoff });
      process.exit(6);
    }
    const raw = JSON.parse(ghApi("repos/{owner}/{repo}/issues/" + n)) as {
      number: number;
      title: string;
      body: string | null;
      html_url: string;
      state?: string;
      author_association?: string;
    };
    if (raw.state === "closed" && readWaiting(home, n)) {
      if (!queueJob) leaveQueue(n, "stopped");
      clearWaiting(home, n);
      out({ issue: n, status: "closed", summary: "Closed while it waited for the usage reset." });
      break;
    }
    if (!trustedAuthor(raw.author_association)) {
      console.error(
        `Job #${n} not started: its author is not the owner or a collaborator (${raw.author_association ?? "unknown"}). Copy the request into an issue of your own.`,
      );
      out({ issue: n, status: "untrusted_author" });
      process.exit(7);
    }
    const activation = loadActivation(home, "activation.yml");
    // A level may say strong, mid or cheap: the project's agent fills in its own model.
    const hostLevels = Object.fromEntries(
      Object.entries(activation.levels).map(([k, l]) => [
        k,
        { model: hostModel(activation.orchestrator.name, l.model) },
      ]),
    );
    // Only the library agents this project's activation names are loaded (the agent library, #296).
    const library = projectAgents(
      activation.roles,
      hostLevels,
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
    const ctx: RunIssueContext = { root, home, repo: projectRepo(), gh: ghApi, tg, pending };
    const wait = readWaiting(home, n);
    if (!queueJob && wait?.queue !== undefined) {
      // Started by hand: from here on the job is this machine's, also when it has to wait again.
      leaveQueue(n, "started_by_hand");
      writeWaiting(home, { ...wait, queue: undefined, root, options: args.slice(1) });
    }
    const result = runJob(
      { root, home, pluginDir: factoryRoot(), cli: cliPath(), agents, orchestrator: activation.orchestrator },
      { number: raw.number, title: raw.title, body: raw.body ?? "", url: raw.html_url },
      activation.budgets,
      {
        ...systemJobDeps(ctx),
        // GitHub Actions is gone after the job: nothing could go on there. A worker's container is too, but the worker stays.
        ...(process.env.CI || (process.env.FACTORY_HEADLESS && !queueJob)
          ? {}
          : { waits: { options: args.slice(1), queue: queueJob } }),
      },
      activation.jobs.extra_allowed_tools,
    );
    if (process.env.FACTORY_WAITER !== "1" && !queueJob) startWaiting(home);
    // Final acceptance (#254): check the job's pull request on a fresh copy and get the merge decided.
    let acceptance: Acceptance | undefined;
    const prNumber = Number(/\/pull\/(\d+)/.exec(result.pullRequest ?? "")?.[1]);
    if (result.status === "done" && prNumber && !args.includes("--no-accept"))
      acceptance = await acceptJob(
        { ...ctx, holdout: holdoutDir(projectName(root, register())), activation },
        raw,
        result,
        prNumber,
      );
    // A refused job has told the owner already.
    if (
      tg &&
      result.status !== "done" &&
      result.status !== "paused" &&
      result.status !== "waiting_usage" &&
      !result.status.startsWith("refused_")
    ) {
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
  case "wait-job": {
    // Beside a job that waits for a usage reset: starts it again at its time. `--stop`: the job does not go on.
    const n = Number(args[0]);
    if (!Number.isInteger(n) || n <= 0) {
      console.error("usage: factory wait-job <issue-number> [--stop]");
      process.exit(2);
    }
    if (args.includes("--stop")) {
      const was = readWaiting(home, n);
      if (was?.queue !== undefined && !leaveQueue(n, "stopped") && (withWorker(n) || runningJob(home, n))) {
        console.error(`Job #${n} runs now, it does not wait.`);
        out({ issue: n, status: "already_running" });
        process.exit(1);
      }
      clearWaiting(home, n);
      out({ issue: n, status: was ? "stopped" : "not_waiting" });
      break;
    }
    await waitForJob(home, n, {
      now: () => new Date(),
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
      run: (job) => {
        // An update may have replaced this version; the next session starts the wait again with the new one.
        if (!existsSync(cliPath())) process.exit(1);
        spawnSync(
          process.execPath,
          [cliPath(), "--project", job.root, "run-issue", String(n), ...(job.options ?? [])],
          { cwd: job.root, env: { ...process.env, FACTORY_WAITER: "1" }, stdio: "inherit" },
        );
      },
      giveUp: (job) =>
        spawnSync(
          process.execPath,
          [
            cliPath(),
            "--project",
            job.root,
            "notify",
            "job_stopped",
            `Job #${n} waited for the usage reset, but its start failed for a day. Start it again: run-issue ${n}. Log: ${join(homePaths.state(home), "waiting", `${n}.log`)}`,
          ],
          { stdio: "inherit" },
        ),
    });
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
    const ci = projectRepo() ? ciRule(root) : undefined;
    const set = existsSync(homePaths.decisions(home));
    let setup: string | undefined;
    try {
      if (set)
        setup = setupSteps(
          openQuestions(home, loadQuestions(home, cliFactoryDir())),
          existingCode(),
          auditPending(),
        );
    } catch (e) {
      setup = `The kickoff questions in ${homePaths.templates(home)} do not load: tell the owner. ${(e as Error).message.replace(/\s+/g, " ").slice(0, 200)}`;
    }
    let policy: DecisionPolicy | undefined;
    try {
      policy = set ? loadHomePolicy(home) : loadDecisionPolicy(cliFactoryDir(), "decisions.yml");
    } catch (e) {
      console.error(`decisions.yml: ${(e as Error).message.slice(0, 300)}`);
    }
    process.stdout.write(
      [
        "",
        "## Working rules",
        "",
        workingRules(policy, attributionOff()),
        ...(setup ? ["", "## Set up first", "", setup] : []),
        ...(ci ? ["", "## Required first", "", ci] : []),
        "",
        "## Effort",
        "",
        EFFORT_RULES,
        "",
        "## Paths for this session",
        "",
        `- Factory home (FACTORY_HOME): ${home}`,
        `- Job notes: ${homePaths.jobs(home)}/<job>/ (outside the repository; never commit them)`,
        `- Factory CLI (<cli> in the instructions): \`node ${cliPath()} <command>\`, with the path written out. When the file is gone in the middle of the session, the plugin was updated: use the new folder beside the old one.`,
        ...(isCloudSession()
          ? [
              telegramOff()
                ? "- Cloud session: put every question for the owner, except those of the setup, through `<cli> decide <card.json>` first (it knows what needs no question), then ask it here with the same options."
                : "- Cloud session: send every question for the owner, except those of the setup, through `<cli> decide <card.json>` first (Telegram alerts them), then ask it here with the same options. Nothing else goes to Telegram.",
              ...(storage.warn ? [`- ${storage.warn} Tell the owner once.`] : []),
              "- GitHub in a cloud session: `gh pr` and `gh issue` are refused; use `gh api repos/<owner>/<repo>/...` instead, and tell every helper so. Merge only with `<cli> merge <pr> --job <job> --task <task>`: it checks CI, the review and the owner's rules itself.",
            ]
          : []),
        "- When the job ends and no helper is running: `<cli> cleanup`. Remove your own scratch clones too, and name in the report what was kept and why.",
        "",
      ].join("\n"),
    );
    break;
  }
  case "move-out":
  case "move-in": {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { replace: { type: "boolean", default: false } },
    });
    const file = positionals[0];
    if (!file) {
      console.error("usage: factory move-out <file.tgz> | factory move-in <file.tgz> [--replace]");
      process.exit(2);
    }
    // The name can differ between places, the repository does not.
    const name = projectRepo() ?? projectName(root, register());
    try {
      if (command === "move-out") {
        requireHome();
        const queued = existsSync(stateDb())
          ? listQueue(openState(stateDb())).filter((j) => j.repo === name)
          : [];
        const helpers = runningHelpers(home, new Date());
        const busy = [
          ...readJobs(home, name, name)
            .filter((j) => j.alive)
            .map((j) => `the job for #${j.marker.issue} runs`),
          ...queued.map((j) => `job ${j.id} (#${j.issue}) is ${j.status} in the queue`),
          ...readQuestions(home).map((q) => `a question waits for an answer: ${q.title}`),
          ...(helpers
            ? [
                `${helpers} implementer(s) run in a session (one that a closed session left counts for up to 3 hours)`,
              ]
            : []),
          ...(currentPreview(home) ? ["a preview runs (preview --stop)"] : []),
        ];
        if (busy.length) throw new Error(`Not moved, work goes on here: ${busy.join("; ")}`);
        out({
          status: "moved_out",
          project: name,
          ...moveOut(home, name, file, new Date()),
          stays: "raw job logs, queue and costs database, and the hidden acceptance scenarios",
        });
      } else {
        const moved = moveIn(home, name, file, new Date(), values.replace);
        // Registers the project here and takes over newer defaults, never against what the owner changed.
        const { updated, notes } = initProject(
          cliFactoryDir(),
          root,
          home,
          { file: register(), repo: projectRepo(), today: today() },
          ownerDefaults(),
        );
        out({ status: "moved_in", project: name, ...moved, updated, notes });
      }
    } catch (e) {
      console.error((e as Error).message);
      process.exit(1);
    }
    break;
  }
  case "init": {
    // The name comes from the register once the project is in it, so register before choosing the home.
    const report = initProject(
      cliFactoryDir(),
      root,
      home,
      { file: register(), repo: projectRepo(), today: today() },
      ownerDefaults(),
    );
    const settled = factoryHome(root, register());
    if (settled !== home) {
      console.error(`The project's home is ${settled}, not ${home}; run init again.`);
      process.exit(1);
    }
    out({
      status: "ok",
      ...report,
      agent: setAgent(home, detectHost()),
      missing: [...missingRequirements(projectRepo()), ...(storage.warn ? [storage.warn] : [])],
    });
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
    currentHome();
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
      out({ status: "not_configured", ...alertHere(open), open });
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
    const fromRepo = args.includes("--from-repo");
    const [id, ...words] = args.filter((a) => a !== "--from-repo");
    requireHome();
    const q = loadQuestions(home, cliFactoryDir()).find((x) => x.id === id);
    if (!q || !words.join(" ").trim()) {
      console.error(
        "usage: factory kickoff-answer <question-id> [--from-repo] <answer>  (ids: factory kickoff --list)",
      );
      process.exit(2);
    }
    if (fromRepo && (!q.from_repo || readAnswers(home).has(q.id))) {
      console.error(
        q.from_repo
          ? `"${q.id}" has an answer already; only the owner changes it.`
          : `"${q.id}" is the owner's to answer, a repository cannot show it. Ask them.`,
      );
      process.exit(2);
    }
    const policy = applyAnswer(home, q, words.join(" ")).join("; ");
    recordAnswer(home, q, words.join(" "), fromRepo ? "repository" : "session", today());
    const open = openQuestions(home, loadQuestions(home, cliFactoryDir())).map((x) => x.id);
    out({ status: open.length ? "recorded" : "complete", id, open, ...(policy ? { policy } : {}) });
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
    await runListen({
      tg,
      dir,
      root,
      bin: cliPath(),
      chat: (call) => routerFromEnv(factoryRoot()).chat(call),
      projects: (): WatchProject[] => {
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
      },
    });
    break;
  }
  case "session-listen": {
    // Quiet where there is nothing to listen to: no factory project, no Telegram, a headless run.
    if (process.env.FACTORY_HEADLESS || !existsSync(homePaths.activation(home)) || !telegramConfigFromEnv())
      break;
    const dir = spoolDir();
    ensureSpool(dir);
    await runSession({
      dir,
      project: projectName(root, register()),
      bin: cliPath(),
      reply: `answer the owner with: node "${cliPath()}" notify run_finished "<text>"`,
      startHub: () => {
        const log = openSync(join(dir, "hub.log"), "a", 0o600);
        spawn(process.execPath, [cliPath(), "--project", root, "listen"], {
          detached: true,
          stdio: ["ignore", log, log],
        }).unref();
        closeSync(log);
      },
    });
    break;
  }
  case "cleanup":
    // After an interactive job: its helpers' worktrees, branches and containers.
    out(cleanupHelpers(root, dockerCompose));
    break;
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
    const tasks = planDepths(readFileSync(plan, "utf8")).map((t) => ({
      ...t,
      ...checksFor(t.depth),
      reviewer: REVIEW_MODEL[t.depth],
    }));
    if (values.json) out({ plan, tasks });
    else if (!tasks.length) console.log(`No task table in ${plan}`);
    else
      for (const t of tasks)
        console.log(
          `Task ${t.task} · ${t.depth}${t.recorded ? "" : " (no depth recorded)"} · run: ${t.run.join(", ")}` +
            (t.skip.length ? ` · skip: ${t.skip.join(", ")}` : "") +
            ` · reviewer: ${t.reviewer}${t.depth === "light" ? " (only if every change is reviewed)" : ""}`,
        );
    break;
  }
  case "work": {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { json: { type: "boolean", default: false } },
    });
    const only = positionals.map((n) => Number(n.replace(/^#/, "")));
    const repo = projectRepo();
    if (!repo) throw new Error(NO_REMOTE);
    if (only.some((n) => !Number.isInteger(n) || n <= 0)) {
      console.error("usage: factory work [issue numbers] [--json]   (GitHub projects)");
      process.exit(2);
    }
    const issues = ghPages<OpenIssue>(`repos/${repo}/issues?state=open`);
    const pulls = ghPages<RestPull>(`repos/${repo}/pulls?state=open`).map((p) => toOpenPull(p, repo));
    const withWorkers = listedJobs().filter((j) => j.status === "running");
    const work = planWork(
      issues,
      pulls,
      (n) => {
        const dir = join(homePaths.jobs(home), String(n));
        if (readWaiting(home, n) || runningJob(home, n) || withWorkers.some((j) => j.issue === n))
          return {
            files: [],
            waiting: "a headless job works on it or goes on by itself after the usage reset",
          };
        if (!existsSync(dir)) return undefined;
        const waiting = join(dir, "waiting.md");
        return {
          files: readdirSync(dir),
          ...(existsSync(waiting) ? { waiting: readFileSync(waiting, "utf8") } : {}),
        };
      },
      only,
    );
    const missing = only.filter((n) => !work.some((w) => w.issue === n));
    const findings = dueFindings(home, new Date()).length;
    if (values.json) out({ work, notOpen: missing, findings });
    else {
      for (const w of work) console.log(`${w.action.padEnd(6)} #${w.issue} ${w.title} (${w.why})`);
      if (missing.length) console.log(`Not open: ${missing.map((n) => `#${n}`).join(", ")}`);
      if (!work.length) console.log("No open issues to work on.");
      if (findings)
        console.log(`${findings} problem(s) of the factory itself keep coming back: see \`<cli> findings\`.`);
    }
    break;
  }
  case "cost": {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { json: { type: "boolean", default: false } },
    });
    const claudeDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
    const transcripts = join(claudeDir, "projects");
    const costs = readHelperCosts(root, homePaths.jobs(home), transcripts);
    if (values.json) out(positionals[0] ? costs.filter((c) => c.job === positionals[0]) : costs);
    else if (isCloudSession() && !hasTranscripts(transcripts)) console.log(NO_CLOUD_COSTS);
    else console.log(renderCosts(costs, positionals[0]));
    break;
  }
  case "gate": {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { dir: { type: "string", default: root } },
    });
    const [job, task] = positionals;
    if (!job || !task || ![job, task].every((v) => JOB_NAME.test(v))) {
      console.error("usage: factory gate <job> <task> [--dir <worktree>]");
      process.exit(2);
    }
    const dir = resolve(values.dir);
    if (projectRoot(dir) !== projectRoot(root)) {
      console.error(`${dir} is not a checkout of ${root}`);
      process.exit(2);
    }
    if (gitIn(dir, "status", "--porcelain") !== "") {
      console.error("Uncommitted changes: commit first, the result counts for one commit.");
      process.exit(2);
    }
    const commands = gateCommands(dir, loadActivation(policyDir(home), "activation.yml").jobs.final_check);
    if (!commands.length) {
      console.error("No checks found: set jobs.final_check in the home's activation.yml.");
      process.exit(2);
    }
    const started = Date.now();
    const checks = await runGateChecks(commands, dir);
    if (Date.now() - started > 600_000) addNote(home, { kind: "gate_slow" });
    if (checks.some((c) => c.secondRun)) addNote(home, { kind: "gate_second_run" });
    const report: GateReport = {
      task,
      commit: gitIn(dir, "rev-parse", "HEAD") ?? "",
      pass: checks.every((c) => c.ok),
      checks,
      watch: watchFiles(gitIn(dir, "diff", "--name-status", `origin/${defaultBranch()}...HEAD`) ?? ""),
    };
    const folder = join(homePaths.jobs(home), job);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `gate-${task}.json`), JSON.stringify(report));
    const file = join(folder, `gate-${task}.md`);
    writeFileSync(file, renderGate(report));
    out({
      status: report.pass ? "pass" : "fail",
      failed: checks.filter((c) => !c.ok).map((c) => c.name),
      watch: report.watch,
      file,
    });
    process.exit(report.pass ? 0 : 9);
    break;
  }
  case "merge": {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        job: { type: "string" },
        task: { type: "string", default: "1" },
        "dry-run": { type: "boolean", default: false },
      },
    });
    const number = Number(positionals[0]);
    const repo = projectRepo();
    if (!Number.isInteger(number) || number <= 0 || !repo || !JOB_NAME.test(values.job ?? "x")) {
      console.error(
        "usage: factory merge <pr number> [--job <job> --task <task>] [--dry-run]   (GitHub projects)",
      );
      process.exit(2);
    }
    // GitHub works out conflicts only once somebody asks: ask again for a few seconds.
    const readPull = () => JSON.parse(ghApi(`repos/${repo}/pulls/${number}`)) as RestPull;
    let pull = readPull();
    for (let i = 0; i < 5 && pull.state === "open" && pull.mergeable == null; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      pull = readPull();
    }
    const commit = `repos/${repo}/commits/${pull.head.sha}`;
    const runs = JSON.parse(ghApi("--paginate", "--slurp", `${commit}/check-runs?per_page=100`)) as {
      check_runs: RestCheckRun[];
    }[];
    const workflows = JSON.parse(
      ghApi("--paginate", "--slurp", `repos/${repo}/actions/runs?head_sha=${pull.head.sha}&per_page=100`),
    ) as { workflow_runs: RestWorkflowRun[] }[];
    const statuses = JSON.parse(ghApi("--paginate", "--slurp", `${commit}/status?per_page=100`)) as {
      statuses: RestStatus[];
    }[];
    const view = toPullRequest(
      pull,
      newestRuns(
        runs.flatMap((page) => page.check_runs),
        workflows.flatMap((page) => page.workflow_runs),
      ),
      statuses.flatMap((page) => page.statuses),
    );
    gitIn(root, "fetch", "--quiet", "origin");
    gitIn(root, "fetch", "--quiet", "origin", `pull/${number}/head`);
    const notes = values.job ? join(homePaths.jobs(home), values.job) : undefined;
    const read = (name: string) => {
      const f = notes && join(notes, name);
      return f && existsSync(f) ? readFileSync(f, "utf8") : undefined;
    };
    const gate = read(`gate-${values.task}.json`);
    // The same change has the same patch id, also after the base branch was merged in.
    const patch = (commit: string) => {
      const diff = spawnSync(
        "git",
        ["-C", root, "diff", "--binary", `origin/${view.baseRefName}...${commit}`],
        {
          maxBuffer: 256 * 1024 * 1024,
        },
      );
      if (diff.status !== 0) return undefined;
      return spawnSync("git", ["patch-id", "--verbatim"], {
        input: diff.stdout,
        encoding: "utf8",
      }).stdout.split(" ")[0];
    };
    const reviews = Object.fromEntries(
      (notes && existsSync(notes) ? readdirSync(notes) : [])
        .filter((f) => /^review.*\.md$/.test(f))
        .map((f) => [f, readFileSync(join(notes!, f), "utf8")]),
    );
    const tasks = planDepths(read("plan.md") ?? "");
    const blockers = mergeBlockers({
      pr: view,
      defaultBranch: pull.base.repo.default_branch,
      depth: tasks.find((t) => t.task === values.task)?.depth,
      reviews: Object.values(reviews),
      taskReview: newestReview(
        reviews,
        values.task,
        tasks.map((t) => t.task),
      ),
      confirmation: read(`confirm-${values.task}.md`),
      reviewedNow: (commit) => {
        const seen = patch(commit);
        return seen !== undefined && seen !== "" && seen === patch(view.headRefOid);
      },
      gate: gate ? (JSON.parse(gate) as GateReport) : undefined,
      policy: classify(loadHomePolicy(home), "merge_to_main").class,
      ownerApproved: ownerApprovedMerge(homePaths.decisionLog(home), number),
      headless: process.env.FACTORY_HEADLESS === "1",
    });
    const held = pull.state === "open" ? protectionBlocker(pull) : undefined;
    if (held) blockers.push(held);
    if (blockers.length || values["dry-run"]) {
      if (blockers.length && !values["dry-run"]) addNote(home, { kind: "merge_refused" });
      out({ status: blockers.length ? "refused" : "ready", pr: number, missing: blockers });
      process.exit(blockers.length ? 9 : 0);
    }
    const commits = isCloudSession()
      ? ghPages<{ commit: { message: string } }>(`repos/${repo}/pulls/${number}/commits`)
      : undefined;
    ghApi(
      ...mergeArgs(
        repo,
        pull,
        commits?.map((c) => c.commit.message),
      ),
    );
    if (!view.isCrossRepository) gitIn(root, "push", "--quiet", "origin", "--delete", view.headRefName);
    if (Number(/^Round: (\d+)/m.exec(read(`review-${values.task}.md`) ?? "")?.[1]) >= 3)
      addNote(home, { kind: "review_rounds" });
    out({ status: "merged", pr: number });
    break;
  }
  case "findings": {
    // What keeps coming back in the factory itself (src/learning/friction.ts), and what becomes an issue of it.
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        title: { type: "string" },
        "body-file": { type: "string" },
        approved: { type: "string" },
      },
    });
    const [action, what] = positionals;
    const now = new Date();
    requireHome();
    const due = dueFindings(home, now);
    const own = ownNotes(home, now);
    if (!action) {
      for (const f of due) console.log(`${f.id}: ${f.title}\n${f.body}\n`);
      if (own.length)
        console.log(`Own notes, private:\n${own.map((n) => `${n.id}: ${n.text}`).join("\n")}\n`);
      console.log(
        due.length || own.length
          ? `Next: findings publish <id>, or in own words without anything of the project: findings publish <own:id> --title <t> --body-file <f>. Not worth it: findings drop <id>. Issues left this week: ${leftThisWeek(home, now)}.`
          : "Nothing keeps coming back.",
      );
      break;
    }
    if (action === "note" && what) {
      addNote(home, { kind: "own", text: positionals.slice(1).join(" ") }, now);
      break;
    }
    if (action === "drop" && what) {
      markHandled(home, what, undefined, now);
      break;
    }
    // Only what is still open here, so nothing goes out twice and an id is never a free text.
    const written = own.some((n) => n.id === what);
    const finding: Finding | undefined =
      written && what && values.title && values["body-file"]
        ? { id: what, title: values.title, body: readFileSync(values["body-file"], "utf8") }
        : due.find((f) => f.id === what);
    if (action !== "publish" || !finding) {
      console.error(
        "usage: factory findings [note <text> | drop <id> | publish <id> | publish <own:id> --title <t> --body-file <f>] [--approved <code>]",
      );
      process.exit(2);
    }
    if (written) {
      const details = privateDetails(`${finding.title}\n${issueBody(finding)}`, privateNames());
      if (details.length) {
        out({ status: "kept_back", because: details });
        process.exit(8);
      }
    }
    const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
    const all = `repos/${FACTORY_REPO}/issues`;
    const week = ghPages<KnownIssue>(`${all}?state=all&since=${since}`);
    if (!leftThisWeek(home, now) || madeThisWeek(week, now) >= MAX_PER_WEEK) {
      out({ status: "limit", hint: "No more findings this week; it stays here." });
      process.exit(9);
    }
    // A job without a person watching cannot have asked anybody.
    const approved = values.approved === approvalCode(finding) && process.env.FACTORY_HEADLESS !== "1";
    if (classify(loadHomePolicy(home), "publish_finding").class === "ask" && !approved) {
      out({
        status: "ask_owner",
        repo: FACTORY_REPO,
        title: finding.title,
        body: issueBody(finding),
        hint: `Show the owner this text; after their yes run it again with --approved ${approvalCode(finding)}.`,
      });
      process.exit(3);
    }
    const open = reported(finding.id, ghPages<KnownIssue>(`${all}?state=open`));
    const number: number =
      open ??
      (
        JSON.parse(
          ghApi(
            `repos/${FACTORY_REPO}/issues`,
            "-f",
            `title=${finding.title}`,
            "-f",
            `body=${issueBody(finding)}`,
            "-f",
            `labels[]=${FINDING_LABEL}`,
          ),
        ) as { number: number }
      ).number;
    markHandled(home, finding.id, number, now);
    out({ status: open ? "already_reported" : "published", issue: number });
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
        ` · daily caps: $${b?.model_daily_usd ?? "none"} per paid model, $${b?.product_daily_usd ?? "none"} per product` +
        ` · voice ${voiceOn() ? "on (paid)" : "off"}`,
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
    const rows = projectRows(loadRegister(file), jobStats);
    if (values.json) {
      out({ file, projects: rows });
      break;
    }
    if (!rows.length) console.log(`No projects in ${file}. Add one with: factory projects add <owner/repo>`);
    for (const line of overviewText(rows)) console.log(line);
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
    const refused = values["dry-run"] ? undefined : headlessProblem();
    if (refused) {
      console.error(refused);
      process.exit(1);
    }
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
    process.exit(result.status === "failed" ? REPORTED_FAILURE : 0);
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
    const budgetFlag = args.indexOf("--budget");
    const visibility = repoVisibility();
    const audited = runAudit({
      root,
      home,
      repo: projectRepo(),
      visibility,
      noReview: args.includes("--no-review"),
      budgetTokens: budgetFlag >= 0 ? Number(args[budgetFlag + 1]) : undefined,
    });
    if (audited.status !== "reported") {
      out(audited);
      if (audited.status === "review_failed") process.exit(1);
      break;
    }
    const { reported } = audited;
    const dir = reported.dir;
    if (args.includes("--no-card")) {
      out({ status: "reported", ...reported });
      break;
    }
    const tgConfig = telegramConfigFromEnv();
    if (!tgConfig) {
      // The session asks instead and records the pick with `audit-pick`.
      const findings = readFindings(dir);
      const alert = findings.length ? alertHere([pickCard(findings, visibility)]) : {};
      out({ status: "not_configured", ...alert, ...reported });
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
      visibility,
    }).catch((e: unknown) => {
      if (!(e instanceof SwitchedOffError)) throw e;
      out({ status: "not_configured", hint: SWITCHED_OFF, ...reported });
      process.exit(3);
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
        "usage: factory audit-pick <numbers|all|none> [--publish-security]  (after `factory audit`; numbers from report.md)",
      );
      process.exit(2);
    }
    const publishSecurity = args.includes("--publish-security");
    const answer = args.filter((a) => a !== "--publish-security").join(" ");
    const picked = parseNumbers(answer, readFindings(dir));
    const visibility = repoVisibility();
    out({ dir, visibility, ...applyPick(dir, picked, createProjectIssue, { visibility, publishSecurity }) });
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
    const dir = weeklyDir();
    if (process.platform === "darwin" && action !== "status") {
      // Up to 0.18 a launchd timer started the run: take it away, or there would be two.
      const label = "com.ai-factory.weekly";
      const plist = join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
      if (existsSync(plist)) {
        spawnSync("launchctl", ["bootout", `gui/${process.getuid?.() ?? 0}/${label}`]);
        rmSync(plist);
      }
    }
    if (action === "install") {
      if (!existsSync(join(factoryRoot(), ".git"))) {
        console.error(
          "schedule install: run it from a checkout of the factory; its fixes become pull requests there",
        );
        process.exit(2);
      }
      setWeeklyCheckout(dir, factoryRoot());
    } else if (action === "remove") setWeeklyCheckout(dir, "");
    const state = weeklyState(dir, new Date());
    out({
      status: !state.checkout ? "off" : state.missing ? "checkout_missing" : "on",
      ...state,
      when: "in the background when the factory starts and the last run is 7 days old",
      log: weeklyLog(dir),
    });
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
    if (isCloudSession()) {
      out({
        status: "not_available",
        hint: "A preview runs on the owner's computer: a cloud session has no page to open",
      });
      process.exit(5);
    }
    const card = CardSchema.parse({
      event: "deploy",
      title: `Start a local preview of ${basename(root)}?`,
      context: `Runs \`${cfg.start}\` in the project folder on this machine and serves ${cfg.url} until you stop it (preview --stop).`,
      options: [{ label: "Start it" }, { label: "Not now" }],
      recommended: 0,
    });
    const c = classify(loadHomePolicy(home), card.event);
    const result = await askOwner(client(card), card, {
      timeoutMinutes: c.timeoutMinutes,
      repo: projectRepo(),
    });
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
    // The job queue in the state database: `add <issue> [--priority n]` and `remove <issue> [--force]` for this
    // project, `list`, `simulate`.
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
      // One job for an issue: a second one would run it again after the first is done.
      const listed = listedJobs().find((j) => j.issue === issue);
      const wait = readWaiting(home, issue);
      const running = listed?.status === "running" || (!listed && runningJob(home, issue));
      if (listed || running || (wait && wait.queue === undefined)) {
        const status = running ? "already_running" : wait ? "waiting" : "already_queued";
        const text = {
          already_running: "it is running already",
          waiting: `it waits for the usage reset and goes on by itself after ${wait?.until}`,
          already_queued: "it is in the queue already",
        }[status];
        console.error(`Job #${issue} not queued again: ${text}.`);
        if (listed?.status === "running") console.error(stuckHint(listed));
        out({ status, id: listed?.id, issue, priority: listed?.priority });
        break;
      }
      const id = enqueue(
        openState(stateDb()),
        { project: projectName(root, register()), repo, issue, priority },
        new Date(),
      );
      out({ status: "queued", id, issue, priority });
    } else if (action === "remove") {
      const issue = Number(args[1]);
      if (!Number.isInteger(issue) || issue <= 0) {
        console.error("usage: factory queue remove <issue> [--force]");
        process.exit(2);
      }
      const job = listedJobs().find((j) => j.issue === issue);
      if (!job) {
        out({ issue, status: "not_queued" });
        break;
      }
      const running = job.status === "running";
      const force = args.includes("--force");
      if (running && force) dropClaim(home, issue);
      // The claim, kept until this process ends, replaces a dead worker's: nothing starts the issue meanwhile.
      if (running && ((!force && workerLives(job, new Date())) || !claimIssue(home, issue))) {
        console.error(
          `Job #${issue} not removed: its worker ${job.worker} seems to run on this machine. Stop that one first; if its number belongs to another program by now: factory queue remove ${issue} --force`,
        );
        out({ id: job.id, issue, status: "already_running" });
        process.exit(1);
      }
      if (!removeJob(openState(stateDb()), job, new Date())) {
        console.error(
          `Job #${issue} not removed: a worker has just taken it or ended it. Look again: queue list`,
        );
        out({ id: job.id, issue, status: "changed" });
        process.exit(1);
      }
      if (readWaiting(home, issue)?.queue !== undefined) clearWaiting(home, issue);
      if (running) console.error(`Job #${issue} was with worker ${job.worker}. ${mayRun(job)}`);
      out({ id: job.id, issue, status: "stopped" });
    } else if (action === "list") out(listQueue(openState(stateDb())));
    else if (action === "simulate")
      console.log(simulationReport({ products: 100, busyProducts: 10, seed: 42 }, [2, 4, 8, 16]));
    else {
      console.error(
        "usage: factory queue add <issue> [--priority n] | remove <issue> [--force] | list | simulate",
      );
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
    for (;;) {
      const db = openState(stateDb());
      const r = workOne(db, backend, {
        worker: workerName(backend),
        homeOf: (p) => join(homesBase(), p),
        factoryRoot: factoryRoot(),
        guardsBase: join(dirname(stateDb()), "guards"),
        image: flag("--image"),
      });
      db.close();
      if (r) {
        out({ id: r.job.id, project: r.job.project, issue: r.job.issue, status: r.status, exit: r.exitCode });
        const cfg = r.gaveUp ? telegramConfigFromEnv() : undefined;
        if (cfg)
          await notifyOwner(
            tgClient(cfg),
            "job_stopped",
            `Job #${r.job.issue} does not go on by itself: its container did not start, or its results could not be copied back. Queue it again: queue add ${r.job.issue}. Log: ${r.log}`,
            r.job.repo,
          ).catch((e: Error) => console.error(`owner not told: ${e.message}`));
        syncState();
      }
      if (args.includes("--once")) break;
      if (!r) await new Promise((res) => setTimeout(res, 30_000));
    }
    break;
  }
  case "telegram": {
    // The off switch (src/telegram/switch.ts)
    const [to = "status"] = args;
    if (!["off", "on", "status"].includes(to)) {
      console.error("usage: factory telegram off|on|status");
      process.exit(2);
    }
    if (to !== "status" && isCloudSession()) {
      console.error(
        `The environment's settings decide here: ${to === "off" ? "add" : "remove"} the variable FACTORY_TELEGRAM=off there. It counts from a session's next start.`,
      );
      process.exit(2);
    }
    if (to !== "status") switchTelegram(to === "off");
    const off = switchedOff() || offInShell;
    const configured = process.env.FACTORY_TELEGRAM_BOT_TOKEN && process.env.FACTORY_TELEGRAM_OWNER_ID;
    out({
      telegram: off ? "off" : configured ? "on" : "not_configured",
      ...(to === "off" ? { note: "A running hub stops within half a minute" } : {}),
      ...(to === "on"
        ? {
            note: offInShell
              ? "Still off: FACTORY_TELEGRAM=off is set in this shell, remove it there"
              : "The next session you open starts the hub",
          }
        : {}),
    });
    break;
  }
  case "telegram-whoami": {
    if (isCloudSession()) {
      console.error("telegram-whoami reads the bot's messages: run it on the computer that sets the bot up");
      process.exit(2);
    }
    if (telegramOff()) {
      console.error("Telegram is switched off: `factory telegram on` first");
      process.exit(2);
    }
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
      "usage: factory [--project <path>] decide <card.json> | log-decision <card.json> <result> | notify <event> <text> | usage-check <usage.jsonl> | run-issue <n> | wait-job <n> [--stop] | coach [--days 7] [--dry-run] | garden [--dry-run] | permission | init | move-out <file> | move-in <file> [--replace] | migrate-out | home | lead-prompt | telegram off|on|status | telegram-whoami | kickoff [--list] | audit [--no-review] [--no-card] [--skip] | audit-pick <numbers|all|none> | kickoff-answer <id> <answer> | listen | session-listen | cleanup | findings [note|publish|drop] | inbox-ack <id> | models [--capability c] | delegate <capability> [--input f] [--image f] [--audio f] [--out f] | projects [add|set] | db migrate|summary|backup <file> | queue add <issue> [--priority n]|remove <issue> [--force]|list|simulate | worker [--once] [--image tag] [--host h --remote-dir d --env-file f]",
    );
    process.exit(2);
}
