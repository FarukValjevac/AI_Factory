// Intake audit, step 1: the checks that cost no tokens. They run on a fresh clone of the project's committed tree
// (so "set up from a fresh clone" is itself a check and the project is never touched), use the tools the
// repository already has and report what is absent as skipped, never as failed. No model calls.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ciOnPullRequests } from "./ci.js";
import { duplicateRules } from "../learning/garden.js";
import { KEY_PATTERNS } from "../models/privacy.js";
import { guarded } from "../jobs/guarded.js";

export type CheckStatus = "pass" | "fail" | "skipped" | "info";

export interface CheckResult {
  id: string;
  area: string;
  status: CheckStatus;
  detail: string;
  ms?: number;
  data?: unknown;
}

export interface RunOutput {
  status: number | null;
  stdout: string;
  stderr: string;
  ms: number;
}

export type Runner = (cmd: string, args: string[], cwd: string, timeoutMs?: number) => RunOutput;

export const runCommand: Runner = (cmd, args, cwd, timeoutMs = 600_000) => {
  const start = Date.now();
  const r = spawnSync(...guarded(cmd, args), {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, CI: "1" },
  });
  return {
    status: r.error ? null : r.status,
    stdout: r.stdout ?? "",
    stderr: `${r.stderr ?? ""}${r.error ? r.error.message : ""}`,
    ms: Date.now() - start,
  };
};

export interface ChecksOptions {
  run?: Runner;
  /** owner/name on GitHub, for the CI status; without it that check is skipped. */
  repo?: string;
  /** The project's selfcheck, when its home defines defects (selfcheck.yml); without it that check is skipped. */
  selfcheck?: () => CheckResult;
}

export interface ChecksReport {
  commit: string;
  checks: CheckResult[];
}

export const SCRIPTS = ["build", "typecheck", "lint", "test"] as const;
const TODO = /\b(?:TODO|FIXME|HACK|XXX)\b/;
const tail = (s: string, n = 1500) => s.trim().slice(-n);

/** Runs every check on a fresh clone of `root`'s HEAD; the clone is removed afterwards. */
export function runChecks(root: string, opts: ChecksOptions = {}): ChecksReport {
  const run = opts.run ?? runCommand;
  const dir = mkdtempSync(join(tmpdir(), "intake-"));
  try {
    const clone = run("git", ["clone", "--quiet", "--no-hardlinks", root, dir], root);
    if (clone.status !== 0) throw new Error(`git clone of ${root} failed: ${tail(clone.stderr, 300)}`);
    const commit = run("git", ["rev-parse", "HEAD"], dir).stdout.trim();
    const files = run("git", ["ls-files", "-z"], dir).stdout.split("\0").filter(Boolean);
    return {
      commit,
      checks: [
        ...npmChecks(dir, run),
        opts.selfcheck?.() ??
          skipped("selfcheck", "tests", "no planted defects defined (selfcheck.yml in the home)"),
        secretsCheck(dir, files, run),
        ciConfigCheck(dir),
        ciStatusCheck(opts.repo, run, root),
        ...docsChecks(dir, files),
        agentContextCheck(dir, files),
        sizesCheck(dir, files),
        hotspotsCheck(dir, run),
        todosCheck(dir, files),
      ],
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function skipped(id: string, area: string, detail: string): CheckResult {
  return { id, area, status: "skipped", detail };
}

/** Setup, build, typecheck, lint, tests, dependency audit and outdated packages, for npm projects. */
function npmChecks(dir: string, run: Runner): CheckResult[] {
  const ids = ["setup", ...SCRIPTS, "deps-audit", "deps-outdated"];
  const areaOf = (id: string) => (id.startsWith("deps") ? "dependencies" : id === "test" ? "tests" : "build");
  const skipAll = (why: string) => ids.map((id) => skipped(id, areaOf(id), why));
  const pkgFile = join(dir, "package.json");
  // shortcut: npm projects only; add other stacks (pnpm, yarn, Python, Go) when the first such project comes in.
  if (!existsSync(pkgFile)) return skipAll("no package.json (only npm projects are checked)");
  if (["pnpm-lock.yaml", "yarn.lock", "bun.lockb"].some((f) => existsSync(join(dir, f))))
    return skipAll("pnpm, yarn or bun project (only npm is checked)");
  const pkg = JSON.parse(readFileSync(pkgFile, "utf8")) as {
    scripts?: Record<string, string>;
    dependencies?: object;
    devDependencies?: object;
  };
  const locked = existsSync(join(dir, "package-lock.json"));
  const hasDeps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length > 0;
  const out: CheckResult[] = [];
  let setupOk = true;
  if (!hasDeps)
    out.push({ id: "setup", area: "build", status: "pass", detail: "no dependencies to install" });
  else {
    const args = locked ? ["ci", "--no-audit", "--no-fund"] : ["install", "--no-audit", "--no-fund"];
    const r = run("npm", args, dir);
    setupOk = r.status === 0;
    out.push({
      id: "setup",
      area: "build",
      status: setupOk ? "pass" : "fail",
      detail: setupOk ? `npm ${args[0]} on a fresh clone` : `npm ${args[0]} failed: ${tail(r.stderr)}`,
      ms: r.ms,
    });
  }
  for (const s of SCRIPTS) {
    if (!pkg.scripts?.[s]) out.push(skipped(s, areaOf(s), `no "${s}" script in package.json`));
    else if (!setupOk) out.push(skipped(s, areaOf(s), "setup failed"));
    else {
      const r = run("npm", ["run", "-s", s], dir);
      out.push({
        id: s,
        area: areaOf(s),
        status: r.status === 0 ? "pass" : "fail",
        detail: r.status === 0 ? `npm run ${s} passed` : `npm run ${s} failed: ${tail(r.stdout + r.stderr)}`,
        ms: r.ms,
      });
    }
  }
  if (!locked || !setupOk) {
    const why = !locked ? "no package-lock.json" : "setup failed";
    out.push(skipped("deps-audit", "dependencies", why), skipped("deps-outdated", "dependencies", why));
    return out;
  }
  out.push(
    auditCheck(run("npm", ["audit", "--json"], dir)),
    outdatedCheck(run("npm", ["outdated", "--json"], dir)),
  );
  return out;
}

export function auditCheck(r: RunOutput): CheckResult {
  try {
    const v = (JSON.parse(r.stdout) as { metadata: { vulnerabilities: Record<string, number> } }).metadata
      .vulnerabilities;
    const serious = (v.high ?? 0) + (v.critical ?? 0);
    const text = ["critical", "high", "moderate", "low"].map((k) => `${v[k] ?? 0} ${k}`).join(", ");
    return {
      id: "deps-audit",
      area: "dependencies",
      status: serious ? "fail" : "pass",
      detail: text,
      data: v,
    };
  } catch {
    return skipped("deps-audit", "dependencies", `npm audit gave no report: ${tail(r.stderr, 300)}`);
  }
}

export function outdatedCheck(r: RunOutput): CheckResult {
  try {
    const o = JSON.parse(r.stdout || "{}") as Record<string, { current?: string; latest?: string }>;
    const major = (v?: string) => Number(v?.split(".")[0]);
    const behind = Object.entries(o).filter(([, p]) => major(p.latest) > major(p.current));
    return {
      id: "deps-outdated",
      area: "dependencies",
      status: Object.keys(o).length ? "info" : "pass",
      detail: `${Object.keys(o).length} outdated, ${behind.length} a major version behind`,
      data: Object.fromEntries(behind.map(([n, p]) => [n, `${p.current} → ${p.latest}`])),
    };
  } catch {
    return skipped("deps-outdated", "dependencies", `npm outdated gave no report: ${tail(r.stderr, 300)}`);
  }
}

const isKey = (line: string) => KEY_PATTERNS.some((p) => p.test(line));

/** Well-known key formats in the tree and in the added lines of the history; reports places, never values. */
// shortcut: a few well-known key formats, not a full scanner; run gitleaks too when a miss matters.
export function secretsCheck(dir: string, files: string[], run: Runner): CheckResult {
  const tree: string[] = [];
  for (const f of files) {
    const text = readText(join(dir, f));
    text?.split("\n").forEach((l, i) => isKey(l) && tree.push(`${f}:${i + 1}`));
  }
  const history = new Set<string>();
  let commit = "";
  const log = run("git", ["log", "--all", "-p", "--no-color", "--format=commit %h"], dir);
  for (const l of log.stdout.split("\n")) {
    if (l.startsWith("commit ")) commit = l.slice(7);
    else if (l.startsWith("+") && !l.startsWith("+++") && isKey(l)) history.add(commit);
  }
  const found = tree.length + history.size;
  return {
    id: "secrets",
    area: "security",
    status: found ? "fail" : "pass",
    detail: found
      ? `key-like strings in ${tree.length} place(s) of the tree and ${history.size} commit(s) of the history`
      : "no key-like strings in the tree or the history",
    data: { tree: tree.slice(0, 20), commits: [...history].slice(0, 20) },
  };
}

function ciConfigCheck(dir: string): CheckResult {
  const ci = ciOnPullRequests(dir);
  return { id: "ci-config", area: "ci", status: ci.ok ? "pass" : "fail", detail: ci.detail };
}

/** The latest finished workflow run on GitHub. */
export function ciStatusCheck(repo: string | undefined, run: Runner, cwd: string): CheckResult {
  if (!repo) return skipped("ci-status", "ci", "not a GitHub repository");
  const r = run(
    "gh",
    ["run", "list", "-R", repo, "-L", "20", "--json", "conclusion,workflowName,headBranch"],
    cwd,
  );
  if (r.status !== 0) return skipped("ci-status", "ci", `gh run list failed: ${tail(r.stderr, 300)}`);
  const runs = JSON.parse(r.stdout || "[]") as {
    conclusion: string;
    workflowName: string;
    headBranch: string;
  }[];
  const last = runs.find((x) => x.conclusion);
  if (!last) return skipped("ci-status", "ci", "no finished workflow runs");
  return {
    id: "ci-status",
    area: "ci",
    status: last.conclusion === "success" ? "pass" : "fail",
    detail: `latest run: ${last.workflowName} on ${last.headBranch} → ${last.conclusion}`,
  };
}

function docsChecks(dir: string, files: string[]): CheckResult[] {
  const top = (re: RegExp) => files.find((f) => !f.includes("/") && re.test(f));
  const readme = top(/^readme(\.|$)/i);
  const licence = top(/^(licen[cs]e|copying)(\.|$)/i);
  const pkgLicence = existsSync(join(dir, "package.json"))
    ? (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { license?: string }).license
    : undefined;
  const setup =
    readme &&
    /install|getting started|set ?up|quick ?start|npm (ci|i)\b|usage/i.test(
      readText(join(dir, readme)) ?? "",
    );
  const agents = top(/^(AGENTS|CLAUDE)\.md$/);
  return [
    {
      id: "licence",
      area: "docs",
      status: licence || pkgLicence ? "pass" : "fail",
      detail: licence ?? (pkgLicence ? `package.json license: ${pkgLicence}` : "no licence file"),
    },
    {
      id: "readme",
      area: "docs",
      status: readme && setup ? "pass" : "fail",
      detail: !readme ? "no README" : setup ? readme : `${readme} has no setup or usage instructions`,
    },
    {
      id: "agent-instructions",
      area: "docs",
      status: agents ? "pass" : "fail",
      detail: agents ?? "no AGENTS.md or CLAUDE.md for coding agents",
    },
  ];
}

/** Every session and helper reads these files in full: about 2,000 tokens. */
const AGENT_FILE_WORDS = 1500;

/** Files for coding agents that are too long, or say the same thing twice. */
function agentContextCheck(dir: string, files: string[]): CheckResult {
  const agentFiles = files.filter(
    (f) =>
      /(^|\/)(AGENTS|CLAUDE)\.md$|^\.claude\/(agents|rules)\/.+\.md$/.test(f) &&
      !lstatSync(join(dir, f)).isSymbolicLink(),
  );
  const long = agentFiles
    .map((f) => ({ f, words: (readText(join(dir, f)) ?? "").split(/\s+/).filter(Boolean).length }))
    .filter((x) => x.words > AGENT_FILE_WORDS)
    .map((x) => `${x.f} has ${x.words} words (over ${AGENT_FILE_WORDS})`);
  const problems = [...long, ...duplicateRules(dir, agentFiles).map((d) => `said twice: ${d.summary}`)];
  return {
    id: "agent-context",
    area: "docs",
    status: problems.length ? "fail" : "pass",
    detail: problems.length
      ? problems.slice(0, 5).join("; ")
      : `${agentFiles.length} file(s) for coding agents, none too long or repeating another`,
    data: problems,
  };
}

const BIG_FILE_LINES = 500;

function sizesCheck(dir: string, files: string[]): CheckResult {
  const sizes = files
    .map((f) => ({ file: f, lines: readText(join(dir, f))?.split("\n").length ?? 0 }))
    .sort((a, b) => b.lines - a.lines);
  const big = sizes.filter((s) => s.lines > BIG_FILE_LINES);
  return {
    id: "file-sizes",
    area: "architecture",
    status: big.length ? "info" : "pass",
    detail: `${files.length} tracked files; ${big.length} over ${BIG_FILE_LINES} lines`,
    data: sizes.slice(0, 10),
  };
}

/** Files changed most often in the last year. */
function hotspotsCheck(dir: string, run: Runner): CheckResult {
  const counts = new Map<string, number>();
  for (const f of run("git", ["log", "--since=1 year ago", "--name-only", "--format="], dir).stdout.split(
    "\n",
  ))
    if (f) counts.set(f, (counts.get(f) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10);
  return {
    id: "hotspots",
    area: "architecture",
    status: "info",
    detail: top.length
      ? `most changed: ${top
          .slice(0, 3)
          .map(([f, n]) => `${f} (${n})`)
          .join(", ")}`
      : "no commits in the last year",
    data: top.map(([file, changes]) => ({ file, changes })),
  };
}

function todosCheck(dir: string, files: string[]): CheckResult {
  const per = files
    .map((f) => ({
      file: f,
      count: (readText(join(dir, f)) ?? "").split("\n").filter((l) => TODO.test(l)).length,
    }))
    .filter((x) => x.count)
    .sort((a, b) => b.count - a.count);
  const total = per.reduce((n, x) => n + x.count, 0);
  return {
    id: "todos",
    area: "maintenance",
    status: total ? "info" : "pass",
    detail: `${total} TODO/FIXME/HACK/XXX marker(s) in ${per.length} file(s)`,
    data: per.slice(0, 10),
  };
}

/** A tracked file's text, or undefined for binaries, links and files over 1 MB. */
function readText(path: string): string | undefined {
  try {
    const st = statSync(path);
    if (!st.isFile() || st.size > 1_000_000) return undefined;
    const buf = readFileSync(path);
    return buf.includes(0) ? undefined : buf.toString("utf8");
  } catch {
    return undefined;
  }
}

/** One line per status for the terminal. */
export function checksSummary(checks: CheckResult[]): Record<CheckStatus, string[]> {
  const out: Record<CheckStatus, string[]> = { pass: [], fail: [], skipped: [], info: [] };
  for (const c of checks) out[c.status].push(c.id);
  return out;
}
