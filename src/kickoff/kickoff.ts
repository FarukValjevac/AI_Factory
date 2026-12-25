// The kickoff: formalities the owner settles before a project's first job (stack, hosting, login, privacy,
// budget, approvals, ...). Questions live in templates/kickoff.yml and answers in kickoff.md, both in the
// project's factory home (src/projects/home.ts), never in the project.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { type Caps, CapsSchema, setCaps } from "../config/activation.js";
import { CardSchema, type Card, type DecisionResult } from "../decisions/card.js";
import { setEventClasses, type DecisionClass } from "../decisions/policy.js";

export const KICKOFF_EVENT = "project_kickoff";
export const KICKOFF_FILE = "kickoff.md";
const QUESTIONS_FILE = join("templates", "kickoff.yml");

/** What picking an option changes in the home's decisions.yml: event → class. */
const PolicySchema = z.record(z.string(), z.enum(["ask", "fyi", "never"]));
const QuestionsSchema = z.object({
  questions: z
    .array(
      z.looseObject({
        id: z.string().regex(/^[a-z0-9-]{1,40}$/),
        from_repo: z.boolean().optional(),
        options: z.array(z.looseObject({ policy: PolicySchema.optional(), budgets: CapsSchema.optional() })),
      }),
    )
    .min(1),
});

type Option = Card["options"][number] & {
  policy?: Record<string, DecisionClass>;
  /** What picking it sets in the home's activation.yml. */
  budgets?: Caps;
};
export type KickoffQuestion = Omit<Card, "options"> & {
  id: string;
  options: Option[];
  /** A repository with code can show the answer (`kickoff-answer --from-repo`); the others are the owner's. */
  from_repo?: boolean;
  /** Its answer belongs into the budgets of activation.yml, also when an option of the project's own names none. */
  sets_caps?: boolean;
};

/** The project's own questions (<home>/templates/kickoff.yml), else the ones shipped with the CLI. */
export function loadQuestions(home: string, fallbackFactoryDir?: string): KickoffQuestion[] {
  const candidates = [join(home, QUESTIONS_FILE)];
  if (fallbackFactoryDir) candidates.push(join(fallbackFactoryDir, QUESTIONS_FILE));
  const file = candidates.find((f) => existsSync(f));
  if (!file) throw new Error(`no kickoff questions found (looked in ${candidates.join(", ")})`);
  const raw = QuestionsSchema.parse(parse(readFileSync(file, "utf8")));
  const ids = raw.questions.map((q) => q.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) throw new Error(`${file}: question ${dup} is listed twice`);
  // A home's own questions from before `from_repo` and `budgets` get them from the shipped ones.
  const shipped = fallbackFactoryDir && file !== candidates.at(-1) ? loadQuestions(fallbackFactoryDir) : [];
  return raw.questions.map((q) => {
    const card = CardSchema.parse({ ...q, event: KICKOFF_EVENT }) as KickoffQuestion;
    // The card drops what it does not know, so the policy and the budgets are put back.
    const known = shipped.find((s) => s.id === q.id);
    const options = card.options.map((o, i) => {
      const { policy, budgets = known && optionFor(known, o.label)?.budgets } = q.options[i]!;
      return { ...o, ...(policy ? { policy } : {}), ...(budgets ? { budgets } : {}) };
    });
    const fromRepo = q.from_repo ?? known?.from_repo;
    const setsCaps = known?.sets_caps || options.some((o) => o.budgets);
    return {
      ...card,
      options,
      ...(fromRepo ? { from_repo: true } : {}),
      ...(setsCaps ? { sets_caps: true } : {}),
    };
  });
}

/** The option an answer names; undefined for an answer in the owner's own words. */
export function optionFor(q: KickoffQuestion, answer: string): Option | undefined {
  const norm = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();
  // The session may add "(Recommended)", Telegram adds the detail; anything else in the answer is the owner's own.
  return q.options.find((o) =>
    ["", " (recommended)", ` (${o.detail ?? ""})`].some((note) => norm(answer) === norm(o.label + note)),
  );
}

/**
 * Applies the policy of the option an answer names to the home's decisions.yml. Says what happened, or undefined when
 * the question sets no policy. An answer in the owner's own words changes nothing: guessing could delegate too much.
 */
export function applyPolicy(home: string, q: KickoffQuestion, answer: string): string | undefined {
  if (!q.options.some((o) => o.policy)) return undefined;
  const option = optionFor(q, answer);
  if (!option)
    return `decisions.yml unchanged: "${q.id}" was answered in the owner's own words; edit ${join(home, "decisions.yml")} to match them`;
  const changed = setEventClasses(home, option.policy ?? {}, `Chosen at the kickoff: ${option.label}`);
  return changed.length
    ? `decisions.yml: ${changed.map((e) => `${e} is now ${option.policy![e]}`).join(", ")}`
    : "decisions.yml already matches";
}

/** The same for the budgets of an option and the home's activation.yml. */
export function applyBudgets(home: string, q: KickoffQuestion, answer: string): string | undefined {
  if (!q.sets_caps) return undefined;
  const file = join(home, "activation.yml");
  const option = optionFor(q, answer);
  if (!option)
    return `activation.yml unchanged: "${q.id}" was answered in the owner's own words; edit budgets in ${file} to match them`;
  const caps = option.budgets;
  if (!caps)
    return `activation.yml unchanged: "${option.label}" names no caps; edit budgets in ${file} to match it`;
  try {
    const changed = setCaps(home, caps);
    return changed.length
      ? `activation.yml: ${changed.map((c) => capText(caps, c)).join(", ")}`
      : "activation.yml already matches";
  } catch (e) {
    return `activation.yml unchanged, set budgets in ${file}: ${(e as Error).message.replace(/\s+/g, " ").slice(0, 200)}`;
  }
}

export const capText = (caps: Caps, cap: string) => `${cap} is now ${caps[cap as keyof Caps] ?? "none"}`;

/** Everything an answer changes in the home, one line each. */
export const applyAnswer = (home: string, q: KickoffQuestion, answer: string): string[] =>
  [applyPolicy(home, q, answer), applyBudgets(home, q, answer)].filter((line) => line !== undefined);

const LINE = /^- \*\*([a-z0-9-]+)\*\* · .*? → (.+?)(?: _\([^)]*\)_)?$/;

/** Answers recorded so far, by question id. */
export function readAnswers(root: string): Map<string, string> {
  const file = join(root, KICKOFF_FILE);
  const answers = new Map<string, string>();
  if (!existsSync(file)) return answers;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = LINE.exec(line);
    if (m) answers.set(m[1]!, m[2]!);
  }
  return answers;
}

/** Where a recorded answer came from: "session", "telegram", "repository" or "owner default". */
export function answerSource(root: string, id: string): string | undefined {
  const file = join(root, KICKOFF_FILE);
  if (!existsSync(file)) return undefined;
  const line = readFileSync(file, "utf8")
    .split("\n")
    .find((l) => LINE.exec(l)?.[1] === id);
  return line && / _\([^,)]*, ([^)]*)\)_$/.exec(line)?.[1];
}

export function openQuestions(root: string, questions: KickoffQuestion[]): KickoffQuestion[] {
  const answers = readAnswers(root);
  return questions.filter((q) => !answers.get(q.id)?.trim());
}

const HEADER =
  "# Kickoff\n\nFormalities the owner settled before the first job. `factory kickoff` asks what is still open;\n" +
  "jobs do not start until every question in `templates/kickoff.yml` has an answer here.\n\n";

/** Records (or replaces) one answer in <home>/kickoff.md. */
export function recordAnswer(
  root: string,
  q: Pick<KickoffQuestion, "id" | "title">,
  answer: string,
  via: string,
  day: string,
): void {
  const text = answer.replace(/\s+/g, " ").trim();
  if (!text) throw new Error(`empty answer for ${q.id}`);
  const file = join(root, KICKOFF_FILE);
  const current = existsSync(file) ? readFileSync(file, "utf8") : HEADER;
  const line = `- **${q.id}** · ${q.title.replace(/\s+/g, " ")} → ${text} _(${day}, ${via})_`;
  const lines = current.split("\n");
  const at = lines.findIndex((l) => LINE.exec(l)?.[1] === q.id);
  if (at >= 0) lines[at] = line;
  else {
    while (lines.length && lines.at(-1) === "") lines.pop();
    // Keep the blank line between the header text and the first answer.
    if (!LINE.test(lines.at(-1) ?? "")) lines.push("");
    lines.push(line, "");
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, lines.join("\n"));
}

/** The answer to keep for a decision result, or undefined when the work must pause. */
export function answerText(q: KickoffQuestion, r: DecisionResult): string | undefined {
  if (r.status === "answered") {
    const detail = q.options[r.index]?.detail;
    return detail ? `${r.option} (${detail})` : r.option;
  }
  if (r.status === "discuss") return r.text;
  return undefined;
}

export interface KickoffRun {
  status: "complete" | "paused";
  answered: string[];
  open: string[];
  /** What the answers changed in decisions.yml and activation.yml. */
  policy?: string[];
}

/** Questions per Telegram message: four cards fit Telegram's 4096 characters with room to spare. */
export const KICKOFF_BATCH = 4;

/** Open questions in groups to ask together; a question with pictures or a diagram goes alone. */
export function kickoffBatches(open: KickoffQuestion[], size = KICKOFF_BATCH): KickoffQuestion[][] {
  const batches: KickoffQuestion[][] = [];
  for (const q of open) {
    const last = batches.at(-1);
    const alone = (c: KickoffQuestion) => Boolean(c.examples?.length || c.diagram);
    if (last && last.length < size && !alone(q) && !alone(last[0]!)) last.push(q);
    else batches.push([q]);
  }
  return batches;
}

/**
 * Asks every open question, several per message when `askBatch` is given; records every answer, and stops after the
 * first batch in which a question pauses (timeout or Later).
 */
export async function runKickoff(
  root: string,
  questions: KickoffQuestion[],
  deps: {
    ask: (q: KickoffQuestion) => Promise<DecisionResult>;
    askBatch?: (qs: KickoffQuestion[]) => Promise<DecisionResult[]>;
    log: (q: KickoffQuestion, r: DecisionResult) => void;
    day: () => string;
  },
): Promise<KickoffRun> {
  const answered: string[] = [];
  const policy: string[] = [];
  const open = openQuestions(root, questions);
  for (const batch of deps.askBatch ? kickoffBatches(open) : open.map((q) => [q])) {
    const results = batch.length > 1 ? await deps.askBatch!(batch) : [await deps.ask(batch[0]!)];
    let paused = false;
    batch.forEach((q, i) => {
      const r = results[i]!;
      deps.log(q, r);
      const text = answerText(q, r);
      if (text === undefined) paused = true;
      else {
        policy.push(...applyAnswer(root, q, text));
        recordAnswer(root, q, text, "telegram", deps.day());
        answered.push(q.id);
      }
    });
    if (paused)
      return {
        status: "paused",
        answered,
        open: openQuestions(root, questions).map((x) => x.id),
        ...(policy.length ? { policy } : {}),
      };
  }
  return { status: "complete", answered, open: [], ...(policy.length ? { policy } : {}) };
}
