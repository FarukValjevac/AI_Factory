// Merge gate for changes to how the factory behaves. A pull request that touches agents, skills or golden
// examples must cite an eval result without regressions and the owner's approval. Any pull request that grows
// the context loaded into every prompt must say why (one in, one out). Paid evals never run here: the PR cites them.

/** Paths whose changes alter agent behaviour. */
export const GATED_PREFIXES = [".claude/agents/", ".claude/skills/", "factory/golden-examples/"];

export interface GateFacts {
  /** Files the pull request changes. */
  changed: string[];
  body: string;
  /** Reads a file of the pull request's head; undefined when it does not exist. */
  read: (path: string) => string | undefined;
  /** Estimated tokens of all prefix files before and after the change. */
  prefixTokens: { base: number; head: number };
}

export interface GateResult {
  gated: string[];
  errors: string[];
}

const line = (body: string, key: string) => body.match(new RegExp(`^${key}:[ \\t]*(.+?)\\s*$`, "m"))?.[1];

/** Problems with an eval result: a scorecard compared with an earlier run, or an ablation verdict. */
export function evalProblems(path: string, text: string): string[] {
  if (/^evals\/results\/ablations\/[^/]+\/verdict\.json$/.test(path)) {
    const { verdict } = JSON.parse(text) as { verdict?: string };
    return verdict === "delete" || verdict === "was-hurting"
      ? []
      : [`${path}: verdict is "${verdict}"; only "delete" or "was-hurting" support removing a piece`];
  }
  if (/^evals\/results\/trials\/[^/]+\/verdict\.json$/.test(path)) {
    const { verdict, dryRun } = JSON.parse(text) as { verdict?: string; dryRun?: boolean };
    if (dryRun) return [`${path}: a dry run, not a real trial`];
    return verdict === "keep" || verdict === "drop" ? [] : [`${path}: no trial verdict`];
  }
  if (!/^evals\/results\/.+\/scorecard\.md$/.test(path))
    return [
      `Eval: must point at evals/results/<run>/scorecard.md, evals/results/ablations/<id>/verdict.json or evals/results/trials/<id>/verdict.json`,
    ];
  const problems: string[] = [];
  if (!/^Compared with `[^`]+`/m.test(text))
    problems.push(
      `${path}: not compared with an earlier run (npm run eval -- score <run> --against <baseline>)`,
    );
  if (/^\| Pass rate \|.*\bworse\b/m.test(text))
    problems.push(`${path}: pass rate is worse than the earlier run`);
  const nowFailing = text.match(/^- Now failing: (.+)$/m)?.[1];
  if (nowFailing && nowFailing !== "none") problems.push(`${path}: tasks now failing: ${nowFailing}`);
  const prot = text.match(/^\| Protected \(security\) tasks passed \| (\d+)\/(\d+) \|/m);
  if (prot && prot[1] !== prot[2]) problems.push(`${path}: protected tasks passed ${prot[1]}/${prot[2]}`);
  return problems;
}

/** Problems with the owner's approval: a decision log for `agent_or_skill_change` where the owner chose Approve. */
export function approvalProblems(path: string, text: string): string[] {
  const problems: string[] = [];
  if (!text.includes("- Event: `agent_or_skill_change`"))
    problems.push(`${path}: not an \`agent_or_skill_change\` decision`);
  if (!/^- Outcome: Chose \*\*[A-D]\) (Approve|Activate|Keep in library)/m.test(text))
    problems.push(
      `${path}: the owner did not choose "Approve" (or, for a role trial, "Activate" / "Keep in library")`,
    );
  if (!/^- Decided by: owner\b/m.test(text)) problems.push(`${path}: not decided by the owner`);
  return problems;
}

export function checkGate(f: GateFacts): GateResult {
  const gated = f.changed.filter((p) => GATED_PREFIXES.some((g) => p.startsWith(g)));
  const errors: string[] = [];
  if (gated.length) {
    const evalPath = line(f.body, "Eval");
    if (!evalPath)
      errors.push(
        "Changes agents, skills or golden examples: add `Eval: evals/results/<run>/scorecard.md` (a run compared with the baseline, committed in this PR).",
      );
    else {
      const text = f.read(evalPath);
      errors.push(
        ...(text === undefined
          ? [`${evalPath} is not in this pull request's tree`]
          : evalProblems(evalPath, text)),
      );
    }
    const approval = line(f.body, "Approval");
    if (!approval)
      errors.push(
        "Changes agents, skills or golden examples: add `Approval: docs/decisions/<file>.md` (the owner's `agent_or_skill_change` decision).",
      );
    else {
      const text = f.read(approval);
      errors.push(
        ...(text === undefined
          ? [`${approval} is not in this pull request's tree`]
          : approvalProblems(approval, text)),
      );
    }
  }
  const { base, head } = f.prefixTokens;
  const budget = line(f.body, "Budget");
  if (head > base && !(budget && budget.length >= 10))
    errors.push(
      `Adds ${head - base} tokens to the prefix files (${base} → ${head}). One in, one out: remove something, or add \`Budget: <why the context must grow>\`.`,
    );
  return { gated, errors };
}
