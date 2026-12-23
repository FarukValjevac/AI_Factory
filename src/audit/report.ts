// Intake audit, step 3: check failures and review findings in one report ranked by impact against effort, kept in
// the factory home. The owner picks from a card which findings become issues in the project; those issues read as
// written by a regular developer, with no word of the factory (lesson 42).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Card, DecisionResult } from "../decisions/card.js";
import type { CheckResult } from "./checks.js";
import type { Finding } from "./review.js";
import type { Checked } from "./verify.js";

export const AUDIT_EVENT = "audit_pick";

export type Ranked = Checked & { n: number };

/** Impact and effort of a failed check, by check id. */
const CHECK_WEIGHT: Record<string, { title: string; impact: Finding["impact"]; effort: Finding["effort"] }> =
  {
    setup: { title: "The project does not install from a fresh clone", impact: "high", effort: "medium" },
    build: { title: "The build fails", impact: "high", effort: "medium" },
    typecheck: { title: "Type errors", impact: "medium", effort: "medium" },
    lint: { title: "Lint errors", impact: "medium", effort: "small" },
    test: { title: "Failing tests", impact: "high", effort: "medium" },
    selfcheck: { title: "Tests miss planted bugs", impact: "high", effort: "medium" },
    "deps-audit": {
      title: "Dependencies with known high or critical vulnerabilities",
      impact: "high",
      effort: "small",
    },
    secrets: { title: "Key-like strings in the code or its history", impact: "high", effort: "small" },
    "ci-config": { title: "CI does not run on pull requests", impact: "high", effort: "small" },
    "ci-status": { title: "The latest CI run failed", impact: "medium", effort: "medium" },
    licence: { title: "No licence", impact: "medium", effort: "small" },
    readme: { title: "README lacks setup instructions", impact: "low", effort: "small" },
    "agent-instructions": { title: "No AGENTS.md for coding agents", impact: "low", effort: "small" },
    "agent-context": {
      title: "Files for coding agents are too long or repeat each other",
      impact: "medium",
      effort: "small",
    },
  };

/** Failed checks a project cannot do without: ranked first, never set aside as intentional or declined. */
const REQUIRED = new Set(["ci-config"]);

/** Failed checks as findings (skipped and info checks are not problems). */
export function checkFindings(checks: CheckResult[]): (Finding & { required?: boolean })[] {
  return checks.flatMap((c) => {
    const w = CHECK_WEIGHT[c.id];
    if (c.status !== "fail" || !w) return [];
    const places = (c.data as { tree?: string[] } | undefined)?.tree ?? [];
    return [
      {
        area: c.area,
        title: w.title,
        evidence: c.detail,
        files: places,
        impact: w.impact,
        effort: w.effort,
        ...(REQUIRED.has(c.id) ? { required: true } : {}),
      },
    ];
  });
}

/** Who can read the project's issues; `unknown` is treated like public. */
export type Visibility = "public" | "private" | "unknown";

/** A weakness an attacker could use: it does not go into issues everyone can read unless the owner chooses that. */
export const isSecurity = (f: Finding) => /security/i.test(f.area) || /vulnerab/i.test(f.title);

const mark = (f: Finding) => (isSecurity(f) ? "🔒 " : "");

function visibilityNote(findings: Ranked[], visibility: Visibility): string {
  if (visibility === "private" || !findings.some(isSecurity)) return "";
  const who = visibility === "public" ? "Everyone can read this repository's issues" : "Issues may be public";
  return `${who}: 🔒 findings are kept back.`;
}

const IMPACT = { high: 3, medium: 2, low: 1 };
const EFFORT = { small: 1, medium: 2, large: 3 };
const score = (f: Finding) => IMPACT[f.impact] / EFFORT[f.effort];

/**
 * By impact over effort, ties in the order given (checks first: they are measured); what is intentional or was
 * declined before comes last, what is required first. Numbered from 1.
 */
export function rank(findings: Checked[]): Ranked[] {
  const settled = (f: Checked) => (f.required ? -1 : Number(Boolean(f.intentional || f.declined)));
  return findings
    .map((f, i) => ({ f, i }))
    .sort((a, b) => settled(a.f) - settled(b.f) || score(b.f) - score(a.f) || a.i - b.i)
    .map(({ f }, i) => ({ ...f, n: i + 1 }));
}

function status(f: Checked): string {
  if (f.required) return " [required]";
  if (f.intentional) return " [looks intentional]";
  if (f.declined) return " [declined before]";
  return f.confirmed === false ? " [not confirmed]" : "";
}

/** The report for the owner, grouped by area, in the factory home. */
export function renderReport(
  findings: Ranked[],
  meta: {
    commit: string;
    budget?: string;
    visibility: Visibility;
    dropped?: { title: string; reason: string }[];
  },
): string {
  const note = visibilityNote(findings, meta.visibility);
  const areas = [...new Set(findings.map((f) => f.area))];
  return [
    `# Audit report`,
    "",
    `Commit ${meta.commit}. ${findings.length} finding(s), ranked by impact against effort.${meta.budget ? ` Review: ${meta.budget}.` : ""}`,
    `Repository: ${meta.visibility}.${note ? ` ${note}` : ""}`,
    "",
    "## Ranked",
    "",
    ...findings.map(
      (f) => `${f.n}. ${mark(f)}${f.title} (${f.area}; impact ${f.impact}, effort ${f.effort})${status(f)}`,
    ),
    "",
    ...areas.flatMap((a) => [
      `## ${a}`,
      "",
      ...findings
        .filter((f) => f.area === a)
        .flatMap((f) => [
          `### ${f.n}. ${f.title}`,
          "",
          `- Impact: ${f.impact} · Effort: ${f.effort} · Source: ${f.source}`,
          `- Evidence: ${f.evidence.replace(/\s+/g, " ")}`,
          ...(f.intentional ? [`- Intentional: ${f.intentional}`] : []),
          ...(f.declined ? [`- Declined before: ${f.declined}`] : []),
          ...(f.confirmed === false ? ["- Not confirmed in the code"] : []),
          ...(f.files.length ? [`- Files: ${f.files.join(", ")}`] : []),
          "",
        ]),
    ]),
    ...(meta.dropped?.length
      ? [
          "## Dropped after checking the code",
          "",
          ...meta.dropped.map((d) => `- ${d.title}: ${d.reason}`),
          "",
        ]
      : []),
  ].join("\n");
}

const TOP = 3;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** A short card: the top findings, and options for the top ones, all or none; Discuss takes numbers. */
export function pickCard(findings: Ranked[], visibility: Visibility): Card {
  const note = visibilityNote(findings, visibility);
  const top = Math.min(TOP, findings.length);
  const lines = findings
    .slice(0, 5)
    .map((f) => `${f.n}. ${mark(f)}${clip(f.title, 40)} (${f.impact}/${f.effort})`);
  return {
    event: AUDIT_EVENT,
    title: `Audit: ${findings.length} finding(s). Which become issues?`,
    context: clip(
      `${note ? `${note}\n` : ""}${lines.join("\n")}\nFull report in the home. Discuss: reply with numbers, e.g. 1 4 7.`,
      400,
    ),
    options: [
      {
        label: `Top ${top}`,
        detail: findings
          .slice(0, top)
          .map((f) => f.n)
          .join(", "),
      },
      { label: `All ${findings.length}` },
      { label: "None" },
    ],
    recommended: 0,
  };
}

/** The finding numbers the owner picked, or undefined when the answer pauses the work. */
export function pickedNumbers(r: DecisionResult, findings: Ranked[]): number[] | undefined {
  if (r.status === "answered") return [findings.slice(0, TOP), findings, []][r.index]?.map((f) => f.n) ?? [];
  if (r.status === "discuss") return parseNumbers(r.text, findings);
  return undefined;
}

/** "1, 4 7" → [1, 4, 7]; "all" and "none" work too; unknown numbers are dropped. */
export function parseNumbers(text: string, findings: Ranked[]): number[] {
  if (/^\s*all\s*$/i.test(text)) return findings.map((f) => f.n);
  const known = new Set(findings.map((f) => f.n));
  return [...new Set((text.match(/\d+/g) ?? []).map(Number))].filter((n) => known.has(n));
}

// Kept equal to COMMAND_TERMS in .claude/hooks/guard-hygiene.mjs by a test.
export const FACTORY_WORDS =
  /\bfactory\b|ai-factory|decision[ -]cards?\b|\bkickoff\b|run-issue|\bclerk\b|implementer agent|lead agent|telegram|\.factory\b/i;

/** An issue for the project, as a regular developer would write it. Throws if it would mention the factory. */
export function issueText(f: Finding): { title: string; body: string } {
  const body = [
    f.evidence,
    ...(f.files.length ? ["", "Where:", ...f.files.map((x) => `- ${x}`)] : []),
    "",
    `Impact: ${f.impact}. Effort: ${f.effort}.`,
  ].join("\n");
  if (FACTORY_WORDS.test(f.title) || FACTORY_WORDS.test(body))
    throw new Error(`finding "${f.title}" mentions the factory; reword it in findings.json, then pick again`);
  return { title: f.title, body };
}

/** An issue created from a finding. */
export interface CreatedIssue {
  n: number;
  title: string;
  url: string;
}

/** Creates one issue per picked finding. */
export function createIssues(
  findings: Ranked[],
  picked: number[],
  gh: (title: string, body: string) => string,
): CreatedIssue[] {
  // check all before creating any
  const texts = findings.filter((f) => picked.includes(f.n)).map((f) => ({ n: f.n, ...issueText(f) }));
  return texts.map((t) => ({ n: t.n, title: t.title, url: gh(t.title, t.body) }));
}

export const readFindings = (dir: string) =>
  JSON.parse(readFileSync(join(dir, "findings.json"), "utf8")) as Ranked[];

export interface PickResult {
  status: "picked" | "paused" | "no_findings";
  picked: number[];
  issues: CreatedIssue[];
  /** Picked security findings that did not become issues, because others could read them. */
  withheld: { n: number; title: string }[];
}

/** Asks the owner which findings of the audit in `dir` become issues, creates them, records the pick there. */
export async function pickFindings(
  dir: string,
  deps: {
    ask: (card: Card) => Promise<DecisionResult>;
    log: (card: Card, r: DecisionResult) => void;
    createIssue: (title: string, body: string) => string;
    visibility: Visibility;
  },
): Promise<PickResult> {
  const findings = readFindings(dir);
  if (!findings.length) return record(dir, { status: "no_findings", picked: [], issues: [], withheld: [] });
  const card = pickCard(findings, deps.visibility);
  const r = await deps.ask(card);
  deps.log(card, r);
  const picked = pickedNumbers(r, findings);
  if (!picked) return { status: "paused", picked: [], issues: [], withheld: [] };
  return applyPick(dir, picked, deps.createIssue, { visibility: deps.visibility });
}

/**
 * Creates the issues for `picked` and records them in picks.json (the audit is then done). Security findings are
 * withheld unless the repository is private or the owner chose to publish them; a later pick adds to the record.
 */
export function applyPick(
  dir: string,
  picked: number[],
  createIssue: (t: string, b: string) => string,
  opts: { visibility: Visibility; publishSecurity?: boolean },
): PickResult {
  const findings = readFindings(dir);
  const before = isPicked(dir)
    ? (JSON.parse(readFileSync(join(dir, "picks.json"), "utf8")) as Partial<PickResult>)
    : {};
  // Audits from before kept only the links.
  const created = (before.issues ?? []).filter((i) => typeof i === "object");
  const open = findings.filter((f) => picked.includes(f.n) && !created.some((i) => i.n === f.n));
  const secret = (f: Finding) => isSecurity(f) && opts.visibility !== "private" && !opts.publishSecurity;
  const go = open.filter((f) => !secret(f)).map((f) => f.n);
  return record(dir, {
    status: "picked",
    picked: [...new Set([...(before.picked ?? []), ...picked])],
    issues: [...created, ...createIssues(findings, go, createIssue)],
    withheld: open.filter(secret).map((f) => ({ n: f.n, title: f.title })),
  });
}

function record(dir: string, r: PickResult): PickResult {
  writeFileSync(join(dir, "picks.json"), JSON.stringify(r, null, 2) + "\n");
  return r;
}

export const isPicked = (dir: string) => existsSync(join(dir, "picks.json"));

/** The newest audit folder under `base` (folders are named by time), if any. */
export function latestAudit(base: string): string | undefined {
  const dirs = existsSync(base)
    ? readdirSync(base)
        .filter((d) => /^\d{4}-/.test(d))
        .sort()
    : [];
  return dirs.length ? join(base, dirs.at(-1)!) : undefined;
}

const NOT_CODE =
  /^(readme|licen[cs]e|copying|changelog|contributing)(\.|$)|^\.git(ignore|attributes)$|^(\.github|\.claude|skills|docs)\/|\.md$/i;

/** Does the repository already hold code (not only a README, licence, docs or CI files)? New projects skip the audit. */
export const hasExistingCode = (tracked: string[]) => tracked.some((f) => !NOT_CODE.test(f));

const SKIPPED = "skipped";

/** The owner picked from an audit (picks.json) or skipped it: jobs may start. */
export function auditDone(base: string): boolean {
  if (existsSync(join(base, SKIPPED))) return true;
  return existsSync(base) && readdirSync(base).some((d) => isPicked(join(base, d)));
}

export function skipAudit(base: string, day: string): void {
  mkdirSync(base, { recursive: true });
  writeFileSync(join(base, SKIPPED), `Audit skipped by the owner on ${day}.\n`);
}
