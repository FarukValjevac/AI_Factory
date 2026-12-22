// Eval CLI.
//   npm run eval -- validate [task-prefix...]
//       prove each task: setup applies, hidden tests fail before, reference solution passes
//   npm run eval -- run [task-prefix...] [--name <run>] [--model <m>] [--runtime claude|codex|opencode] [--exclude <path,...>] [--keep]
//       run the factory headless on each task; results and scorecard go to evals/results/<run>/
//   npm run eval -- score <run> [--against <run>]
//       scorecard for a run, compared with the previous (or named) run
//   npm run eval -- ablate <path|file#Section> [task-prefix...] [--reps 3] [--baseline run1,run2]
//       remove one piece of factory context, re-run, verdict keep / delete / was-hurting
//   npm run eval -- trial <role> [task-prefix...] [--reps 3] [--baseline run1,run2] [--dry-run]
//       run with and without a role on trial (factory/activation.yml `trials`), verdict keep / drop,
//       and a decision card for the owner. --dry-run skips the model (wiring check, no usage)
//   npm run eval -- capability <capability> --models a,b [--run <name>] [--record] [--judge <model>] [--max-usd 0.3]
//       run evals/capabilities/<capability>/ through the model gateway on each model, graded without a model;
//       scorecard to evals/results/capabilities/<run>/, --record writes each model's score into factory/models.yml
//   npm run eval -- selfhost --model local/<name> --gpu-usd-hour <usd> [--reference <id>] [--capabilities a,b] [--run <name>]
//       the self-hosting kit: capability sets on a model of the local server (FACTORY_LOCAL_BASE_URL), timed;
//       scorecards and the filled-in break-even report to evals/results/self-hosting/<run>/
import {
  capabilityScorecard,
  judgeWith,
  loadCases,
  recordScores,
  runCases,
  scoreModels,
} from "../src/evals/capability.js";
import { localProvider, modelUsageLog, withUsageLog } from "../src/models/gateway.js";
import { providerWithHost } from "../src/models/host.js";
import { CAPABILITIES, type Capability } from "../src/models/registry.js";
import { benchCapabilities, fillReport } from "../src/evals/selfhost.js";
import { keepAwake } from "../src/power/keep-awake.js";
import { RUNTIMES } from "../src/runtimes/index.js";
import { runtimeName, type RuntimeName } from "../src/runtimes/runtime.js";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { stringify } from "yaml";
import { parseArgs } from "node:util";
import { format, resolveConfig } from "prettier";
import { isProtected, loadAblationConfig, parsePiece, stats, verdict } from "../src/evals/ablate.js";
import { loadActivation, missingRoleFiles } from "../src/config/activation.js";
import { loadDecisionPolicy, policyEvents } from "../src/decisions/policy.js";
import {
  defaultExec,
  invalidRun,
  runWithRetry,
  parseRoleOverrides,
  runTask,
  type Exec,
  type RoleOverrides,
  type TaskResult,
} from "../src/evals/run.js";
import { armRun, trialCard, trialVerdict } from "../src/evals/trial.js";
import { unnamedImports } from "../src/evals/harvest.js";
import { loadRun, renderMarkdown, score } from "../src/evals/scorecard.js";
import {
  applySolution,
  evalsRootFrom,
  loadTasks,
  prepareWorkdir,
  runChecks,
  TaskSchema,
} from "../src/evals/task.js";

const evalsRoot = evalsRootFrom(process.cwd());
const [command, ...rest] = process.argv.slice(2);
keepAwake(command);

function validate(prefixes: string[]): number {
  let failures = 0;
  for (const task of loadTasks(evalsRoot, prefixes)) {
    const before = prepareWorkdir(evalsRoot, task);
    const failsBefore = runChecks(task, before).some((c) => !c.ok);
    rmSync(before, { recursive: true, force: true });

    const after = prepareWorkdir(evalsRoot, task);
    applySolution(evalsRoot, task, after);
    const results = runChecks(task, after);
    const passesAfter = results.every((c) => c.ok);
    rmSync(after, { recursive: true, force: true });

    const ok = failsBefore && passesAfter;
    if (!ok) failures++;
    console.log(
      `${ok ? "ok  " : "FAIL"} ${task.id}  fails-before=${failsBefore} passes-with-solution=${passesAfter}`,
    );
    if (!passesAfter)
      for (const r of results.filter((c) => !c.ok)) console.log(`     ${r.command}\n${r.output}`);
  }
  return failures ? 1 : 0;
}

interface SetOptions {
  model?: string;
  runtime?: RuntimeName;
  exclude?: string[];
  removeSections?: string[];
  trialRole?: string;
  roles?: RoleOverrides;
  keep?: boolean;
  /** Keep the tasks this run already finished and run only the rest. */
  resume?: boolean;
  exec?: Exec;
  /** Dry runs have no model output by design: no retry for "never started". */
  dryRun?: boolean;
}

/** Runs the factory on a set of tasks and stores every result under evals/results/<name>/. */
function runSet(name: string, prefixes: string[], o: SetOptions): TaskResult[] {
  const out = join(evalsRoot, "results", name);
  mkdirSync(out, { recursive: true });
  const results: TaskResult[] = [];
  for (const task of loadTasks(evalsRoot, prefixes)) {
    const saved = join(out, `${task.id}.json`);
    if (o.resume && existsSync(saved)) {
      const kept = JSON.parse(readFileSync(saved, "utf8")) as TaskResult;
      if (!kept.notStarted) {
        results.push(kept);
        console.log(`kept ${task.id} (already finished)`);
        continue;
      }
    }
    const r = runWithRetry(
      () =>
        runTask(
          evalsRoot,
          task,
          {
            factoryRoot: process.cwd(),
            exclude: o.exclude,
            removeSections: o.removeSections,
            trialRole: o.trialRole,
            roles: o.roles,
            model: o.model,
            runtime: o.runtime,
            keepWorkdir: o.keep,
          },
          o.exec,
        ),
      o.dryRun,
    );
    if (invalidRun(r.usage))
      throw new Error(
        `${task.id}: the run reported "${r.usage.subtype}" with no usage, so the model never worked on it ` +
          `(usage limit reached, or not logged in). Not saved and nothing scored. ` +
          `Rerun later with the same --name and --resume to keep the ${results.length} finished task(s).`,
      );
    results.push(r);
    const { calls = [], ...rest } = r;
    writeFileSync(join(out, `${task.id}.json`), `${JSON.stringify(rest, null, 2)}\n`);
    writeFileSync(join(out, `${task.id}.usage.jsonl`), calls.map((c) => JSON.stringify(c)).join("\n") + "\n");
    if (r.cacheBreaks.length)
      console.log(`     cache break: ${r.cacheBreaks.join(", ")} stopped reading the cache`);
    if (r.notStarted) {
      console.log(`NOT STARTED ${task.id}: not scored; rerun with the same --name and --resume`);
      continue;
    }
    console.log(
      `${r.passed ? "pass" : "FAIL"} ${task.id}  $${r.usage.costUsd.toFixed(2)}  turns=${r.usage.turns}  ` +
        `asks=${r.interventions}  reviews=${r.reviewRounds}  run=${r.usage.subtype}${r.workdir ? `  ${r.workdir}` : ""}`,
    );
  }
  const meta = {
    name,
    model: o.model ?? "agent default",
    runtime: o.runtime ?? "claude",
    exclude: o.exclude ?? [],
    removeSections: o.removeSections ?? [],
    trialRole: o.trialRole ?? null,
    roles: o.roles ?? null,
    prefixes,
  };
  writeFileSync(join(out, "run.json"), `${JSON.stringify(meta, null, 2)}\n`);
  return results;
}

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");

function run(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      name: { type: "string" },
      model: { type: "string" },
      runtime: { type: "string" },
      roles: { type: "string" },
      exclude: { type: "string" },
      keep: { type: "boolean", default: false },
      resume: { type: "boolean", default: false },
    },
  });
  const name = values.name ?? stamp();
  const roles = values.roles ? parseRoleOverrides(values.roles) : undefined;
  const runtime = runtimeName(values.runtime);
  if (roles && runtime !== "claude")
    throw new Error("--roles sets Claude Code agent files: use it with --runtime claude");
  const results = runSet(name, positionals, {
    model: values.model,
    runtime,
    roles,
    exclude: values.exclude ? values.exclude.split(",") : [],
    keep: values.keep,
    resume: values.resume,
  });
  console.log("");
  console.log(writeScorecard(name));
  return results.length ? 0 : 1;
}

/** The most recent other committed-style run (not ablations, trials or smoke runs), to compare against. */
function previousRun(name: string): string | undefined {
  const root = join(evalsRoot, "results");
  return readdirSync(root, { withFileTypes: true })
    .filter(
      (d) =>
        d.isDirectory() &&
        d.name !== name &&
        d.name !== "ablations" &&
        d.name !== "trials" &&
        !d.name.startsWith("smoke-") && // local throwaway runs (gitignored) are never a baseline
        existsSync(join(root, d.name, "run.json")),
    )
    .map((d) => ({ name: d.name, t: statSync(join(root, d.name, "run.json")).mtimeMs }))
    .sort((x, y) => y.t - x.t)[0]?.name;
}

function writeScorecard(name: string, against?: string): string {
  const dir = join(evalsRoot, "results", name);
  const known = policyEvents(loadDecisionPolicy(process.cwd()));
  const card = score(name, loadRun(dir), known);
  const prevName = against ?? previousRun(name);
  const prev = prevName ? score(prevName, loadRun(join(evalsRoot, "results", prevName)), known) : undefined;
  const md = renderMarkdown(card, prev);
  writeFileSync(join(dir, "scorecard.json"), `${JSON.stringify(card, null, 2)}\n`);
  writeFileSync(join(dir, "scorecard.md"), md);
  return md;
}

function scoreCommand(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { against: { type: "string" } },
  });
  const [name] = positionals;
  if (!name) {
    console.error("usage: npm run eval -- score <run> [--against <run>]");
    return 2;
  }
  console.log(writeScorecard(name, values.against));
  return 0;
}

function ablateCommand(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      reps: { type: "string", default: "3" },
      model: { type: "string" },
      baseline: { type: "string" },
    },
  });
  const [piece, ...prefixes] = positionals;
  if (!piece) {
    console.error(
      "usage: npm run eval -- ablate <path|file#Section> [task-prefix...] [--reps 3] [--baseline run1,run2]",
    );
    return 2;
  }
  const { file, section } = parsePiece(piece);
  if (!/^(\.claude|factory)\//.test(file)) {
    console.error(`only factory context under .claude/ or factory/ is copied into eval runs; ${file} is not`);
    return 2;
  }
  const config = loadAblationConfig(process.cwd());
  if (isProtected(piece, config)) {
    console.log(`${piece}: keep (protected). Protected pieces are never proposed for deletion; nothing run.`);
    return 0;
  }
  const reps = Number(values.reps);
  const rate = (all: TaskResult[]) => {
    const rs = all.filter((r) => !r.notStarted);
    return rs.length ? rs.filter((r) => r.passed).length / rs.length : 0;
  };
  const id = `${piece.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "")}-${stamp()}`;
  const baseline = values.baseline
    ? values.baseline.split(",").map((n) => rate(loadRun(join(evalsRoot, "results", n))))
    : Array.from({ length: reps }, (_, i) =>
        rate(runSet(`ablations/${id}/baseline-${i + 1}`, prefixes, { model: values.model })),
      );
  const ablated = Array.from({ length: reps }, (_, i) =>
    rate(
      runSet(`ablations/${id}/without-${i + 1}`, prefixes, {
        model: values.model,
        exclude: section ? [] : [file],
        removeSections: section ? [piece] : [],
      }),
    ),
  );
  const v = verdict(baseline, ablated, config, piece);
  const b = stats(baseline);
  const a = stats(ablated);
  const report = { piece, verdict: v, baseline: { runs: baseline, ...b }, without: { runs: ablated, ...a } };
  const dir = join(evalsRoot, "results", "ablations", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "verdict.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    `${piece}: ${v}. Pass rate with ${b.mean.toFixed(2)} ± ${b.spread.toFixed(2)}, without ${a.mean.toFixed(2)} ± ${a.spread.toFixed(2)}.`,
  );
  return 0;
}

/** Dry runs prepare every workdir and run every check, but never start the orchestrator. */
const dryExec: Exec = (cmd, args, cwd, timeoutMs) =>
  Object.values(RUNTIMES).some((r) => r.bin === cmd)
    ? { pid: 0, output: [], stdout: "", stderr: "", status: 0, signal: null }
    : defaultExec(cmd, args, cwd, timeoutMs);

function trialCommand(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      reps: { type: "string", default: "3" },
      model: { type: "string" },
      baseline: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      id: { type: "string" },
      resume: { type: "boolean", default: false },
    },
  });
  const [role, ...prefixes] = positionals;
  if (!role) {
    console.error(
      "usage: npm run eval -- trial <role> [task-prefix...] [--reps 3] [--baseline run1,run2] [--id <trial id> --resume] [--dry-run]",
    );
    return 2;
  }
  const activation = loadActivation(process.cwd());
  const trial = activation.trials[role];
  if (!trial) {
    console.error(`"${role}" is not on trial: add it under \`trials\` in factory/activation.yml first`);
    return 2;
  }
  if (missingRoleFiles(activation, process.cwd()).includes(role)) {
    console.error(`trial role "${role}" needs .claude/agents/${role}.md or factory/agent-library/${role}.md`);
    return 2;
  }
  const reps = Number(values.reps);
  if (!Number.isInteger(reps) || reps < 1) {
    console.error("--reps must be a positive integer");
    return 2;
  }
  const exec = values["dry-run"] ? dryExec : undefined;
  const id = values.id ?? `${values["dry-run"] ? "dry-" : ""}${role}-${stamp()}`;
  const set = { model: values.model, exec, dryRun: values["dry-run"], resume: values.resume };
  const without = values.baseline
    ? values.baseline.split(",").map((n) => armRun(loadRun(join(evalsRoot, "results", n))))
    : Array.from({ length: reps }, (_, i) =>
        armRun(
          runSet(`trials/${id}/without-${i + 1}`, prefixes, {
            ...set,
            exclude: [`.claude/agents/${role}.md`],
          }),
        ),
      );
  const withRole = Array.from({ length: reps }, (_, i) =>
    armRun(runSet(`trials/${id}/with-${i + 1}`, prefixes, { ...set, trialRole: role })),
  );
  const report = trialVerdict(role, without, withRole, loadAblationConfig(process.cwd()));
  const card = trialCard(report, reps);
  const dir = join(evalsRoot, "results", "trials", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "verdict.json"),
    `${JSON.stringify({ ...report, issue: trial.issue, hypothesis: trial.hypothesis, without, with: withRole, dryRun: values["dry-run"] }, null, 2)}\n`,
  );
  writeFileSync(join(dir, "card.json"), `${JSON.stringify(card, null, 2)}\n`);
  const p = report.passRate;
  console.log(
    `${role}: ${report.verdict}. Pass rate without ${p.without.mean.toFixed(2)} ± ${p.without.spread.toFixed(2)}, ` +
      `with ${p.with.mean.toFixed(2)} ± ${p.with.spread.toFixed(2)}. ${report.reasons.join("; ")}.`,
  );
  console.log(
    `Owner decision: npm run factory -- decide ${join("evals", "results", "trials", id, "card.json")}`,
  );
  return 0;
}

/**
 * Cuts a task from a real project's history into a local set (FACTORY_EVALS): the project at the commit's
 * parent, the commit's test files as hidden tests, its other files as the reference solution.
 */
function harvest(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    options: {
      repo: { type: "string" },
      commit: { type: "string" },
      id: { type: "string" },
      category: { type: "string", default: "bug" },
      title: { type: "string" },
      "prompt-file": { type: "string" },
      check: { type: "string", multiple: true },
      link: { type: "string", default: "node_modules" },
      budget: { type: "string", default: "15" },
      tests: { type: "string", default: "(\\.test\\.|\\.spec\\.|/__tests__/|/tests?/)" },
    },
  });
  const { repo, commit, id, title } = values;
  const promptFile = values["prompt-file"];
  if (!repo || !commit || !id || !title || !promptFile || !values.check?.length) {
    console.error(
      "usage: eval harvest --repo <path> --commit <sha> --id <x00-name> --title <t> --prompt-file <f> --check <cmd>... [--category bug] [--link a,b] [--budget 15]",
    );
    return 2;
  }
  if (!process.env.FACTORY_EVALS) {
    console.error("harvest writes only to a local set: set FACTORY_EVALS to a folder outside any repository");
    return 2;
  }
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" });
  const solution = git("rev-parse", commit).trim();
  const base = git("rev-parse", `${solution}^`).trim();
  const testRe = new RegExp(values.tests);
  const hidden = git("diff", "--name-only", "--diff-filter=AM", base, solution)
    .split("\n")
    .filter((f) => f && testRe.test(f));
  if (!hidden.length) {
    console.error(`commit ${commit} adds or changes no test files`);
    return 2;
  }
  const dir = join(evalsRoot, "tasks", id);
  mkdirSync(join(dir, "hidden"), { recursive: true });
  for (const f of hidden) {
    mkdirSync(dirname(join(dir, "hidden", f)), { recursive: true });
    writeFileSync(join(dir, "hidden", f), execFileSync("git", ["-C", repo, "show", `${solution}:${f}`]));
  }
  const task = {
    id,
    category: values.category,
    title,
    repo: { path: resolve(repo), base, solution, link: values.link.split(",") },
    prompt: readFileSync(promptFile, "utf8").trim() + "\n",
    budget_usd: Number(values.budget),
    protected: values.category === "security",
    hidden_files: hidden,
    checks: values.check,
  };
  TaskSchema.parse(task);
  writeFileSync(join(dir, "task.yml"), stringify(task));
  const existsAtBase = (p: string) => {
    try {
      git("cat-file", "-e", `${base}:${p}`);
      return true;
    } catch {
      return false;
    }
  };
  const unnamed = unnamedImports(
    hidden.map((f) => ({ file: f, content: git("show", `${solution}:${f}`) })),
    existsAtBase,
    task.prompt,
  );
  if (unnamed.length) {
    console.warn(
      `warning: the hidden tests import module(s) the solution adds and the prompt never names:\n${unnamed.map((u) => `  - ${u}`).join("\n")}\nName them (and what the tests expect of them) in the prompt, or a correct fix fails unfairly.`,
    );
  }
  console.log(`${id}: ${hidden.length} hidden test file(s); now: npm run eval -- validate ${id}`);
  return 0;
}

async function capabilityCommand(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      models: { type: "string" },
      judge: { type: "string" },
      "max-usd": { type: "string", default: "0.3" },
      run: { type: "string" },
      record: { type: "boolean", default: false },
    },
  });
  const cap = positionals[0] as Capability;
  if (!CAPABILITIES.includes(cap) || !values.models) {
    console.error(
      "usage: eval capability <capability> --models a,b [--run <name>] [--record] [--judge <model>] [--max-usd 0.3]",
    );
    return 2;
  }
  const provider = providerWithHost("claude");
  const judge = values.judge ? judgeWith(provider, values.judge) : undefined;
  const maxUsd = Number(values["max-usd"]);
  const models = values.models.split(",");
  const cases = loadCases(evalsRoot, cap);
  const { results, stopped } = await runCases(cases, models, provider, { judge, maxUsd });
  for (const r of results)
    console.log(
      `${r.pass ? "pass" : "FAIL"} ${r.model} ${r.id} $${r.costUsd.toFixed(5)} ${r.ms} ms ${r.fails.join("; ")}`,
    );
  if (stopped) console.log(`Stopped at the spend cap of $${maxUsd}: the remaining cases did not run.`);
  const date = new Date().toISOString().slice(0, 10);
  const run = values.run ?? `${cap}-${date}`;
  const dir = join(evalsRoot, "results", "capabilities", run);
  mkdirSync(dir, { recursive: true });
  const card = capabilityScorecard(cap, run, date, results);
  writeFileSync(join(dir, "scorecard.md"), card);
  writeFileSync(join(dir, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
  console.log(`\n${card}\nScorecard: ${join("evals", "results", "capabilities", run, "scorecard.md")}`);
  if (values.record) {
    // Only a model that answered every case gets a score: a run stopped by the cap or a failed call (rate limit,
    // outage) says nothing about quality.
    const failedCall = new Set(
      results.filter((r) => r.fails[0]?.startsWith("call failed")).map((r) => r.model),
    );
    const complete = scoreModels(results).filter((s) => s.cases === cases.length && !failedCall.has(s.model));
    const file = join(process.cwd(), "factory", "models.yml");
    const { text, unknown } = recordScores(readFileSync(file, "utf8"), cap, complete, run, date);
    // Formatted like the rest of the repository, so npm run check stays green.
    writeFileSync(file, await format(text, { ...(await resolveConfig(file)), filepath: file }));
    console.log(
      `Recorded in factory/models.yml: ${complete.map((s) => `${s.model} ${s.score}`).join(", ") || "none"}`,
    );
    if (unknown.length) console.log(`Not in the registry, not recorded: ${unknown.join(", ")}`);
  }
  return 0;
}

async function selfhostCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      model: { type: "string" },
      "gpu-usd-hour": { type: "string" },
      reference: { type: "string" },
      capabilities: { type: "string", default: "summaries,translation" },
      run: { type: "string" },
    },
  });
  const base = process.env.FACTORY_LOCAL_BASE_URL;
  const gpu = Number(values["gpu-usd-hour"]);
  const caps = values.capabilities.split(",") as Capability[];
  if (
    !base ||
    !values.model?.startsWith("local/") ||
    !(gpu >= 0) ||
    caps.some((c) => !CAPABILITIES.includes(c))
  ) {
    console.error(
      "usage: FACTORY_LOCAL_BASE_URL=http://localhost:11434/v1 npm run eval -- selfhost --model local/<name> --gpu-usd-hour <usd> [--reference <model id>=<usd in>/<usd out>] [--capabilities summaries,translation] [--run <name>]",
    );
    return 2;
  }
  // An API model to compare with, with its price: the registry holds no paid text models.
  const ref = /^(\S+)=([\d.]+)\/([\d.]+)$/.exec(values.reference ?? "");
  if (values.reference && !ref) {
    console.error(`--reference ${values.reference}: use <model id>=<USD in>/<USD out> per million tokens`);
    return 2;
  }
  const reference = ref
    ? { id: ref[1]!, price: { input: Number(ref[2]), output: Number(ref[3]) }, evals: {} }
    : undefined;
  // Only the local server: no OpenRouter key needed, no paid call.
  const provider = withUsageLog(localProvider(base), modelUsageLog());
  const runs = await benchCapabilities(evalsRoot, caps, values.model, provider);
  const date = new Date().toISOString().slice(0, 10);
  const run = values.run ?? `selfhost-${date}`;
  const dir = join(evalsRoot, "results", "self-hosting", run);
  mkdirSync(dir, { recursive: true });
  for (const r of runs) {
    writeFileSync(join(dir, `${r.cap}-scorecard.md`), capabilityScorecard(r.cap, run, date, r.results));
    writeFileSync(join(dir, `${r.cap}-results.json`), `${JSON.stringify(r.results, null, 2)}\n`);
  }
  const template = readFileSync(join(process.cwd(), "docs", "self-hosting-report-template.md"), "utf8");
  const report = fillReport(
    template,
    {
      model: values.model,
      date,
      server: base,
      scorecards: runs.map((r) => `[${r.cap}](${r.cap}-scorecard.md)`).join(", "),
    },
    runs,
    gpu,
    reference,
  );
  const file = join(dir, "report.md");
  writeFileSync(file, await format(report, { ...(await resolveConfig(file)), filepath: file }));
  console.log(`${report}\nReport: ${join("evals", "results", "self-hosting", run, "report.md")}`);
  return 0;
}

const commands: Record<string, (argv: string[]) => number | Promise<number>> = {
  validate,
  harvest,
  run,
  score: scoreCommand,
  ablate: ablateCommand,
  trial: trialCommand,
  capability: capabilityCommand,
  selfhost: selfhostCommand,
};
const handler = command ? commands[command] : undefined;
if (!handler) {
  console.error("usage: npm run eval -- validate|run [task-prefix...] (see scripts/eval.ts)");
  process.exit(2);
}
try {
  process.exit(await handler(rest));
} catch (e) {
  console.error(`Stopped: ${(e as Error).message}`);
  process.exit(1);
}
