// An owner's answers for every project: FACTORY_OWNER_DEFAULTS="<question id>=<answer>; <question id>=<answer>"
// answers kickoff questions, so they are not asked again in each project. A project that is already set up follows too,
// as long as it never answered the question itself; what it changed on its own stays.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ZodError } from "zod";
import { type Activation, type Caps, loadActivation, setCaps } from "../config/activation.js";
import {
  type DecisionClass,
  type DecisionPolicy,
  loadDecisionPolicy,
  setEventClasses,
} from "../decisions/policy.js";
import { home as homePaths } from "../projects/home.js";
import { refreshHome } from "../plugin/refresh.js";
import { answerSource, capText, loadQuestions, optionFor, readAnswers, recordAnswer } from "./kickoff.js";

/** How `kickoff.md` marks an answer that came from the owner's defaults. */
export const OWNER_DEFAULT = "owner default";

export interface Followed {
  /** What changed in the home, one line each. */
  updated: string[];
  /** What was ignored or kept, and why. */
  notes: string[];
}

export function parseOwnerDefaults(text = ""): { answers: Map<string, string>; ignored: string[] } {
  const answers = new Map<string, string>();
  const ignored: string[] = [];
  for (const part of text.split(";").map((p) => p.trim())) {
    if (!part) continue;
    const at = part.indexOf("=");
    const id = part.slice(0, at).trim();
    const answer = part
      .slice(at + 1)
      .replace(/\s+/g, " ")
      .trim();
    if (at > 0 && id && answer) answers.set(id, answer);
    else ignored.push(`FACTORY_OWNER_DEFAULTS: "${part}" is not <question id>=<answer>`);
  }
  return { answers, ignored };
}

const classOf = (policy: DecisionPolicy | undefined, event: string) =>
  (["ask", "fyi", "never"] as const).find((c) => policy?.[c].some((e) => e.event === event));

type Budgets = Activation["budgets"];

/** What the owner's defaults have set, by question: the answer and its caps. Homes from before caps have none. */
type CapsSet = Record<string, { answer: string; caps: Caps }>;
const capsFile = (home: string) => join(homePaths.state(home), "owner-caps.json");
function capsSet(home: string): CapsSet {
  try {
    return JSON.parse(readFileSync(capsFile(home), "utf8")) as CapsSet;
  } catch {
    return {}; // not there or damaged: only caps as shipped follow
  }
}

/**
 * Sets the caps of an answer, except those the project chose itself: anything else than what the previous default set
 * or the factory shipped. `set`: what to compare with next time; undefined when the caps do not fit together, so nothing
 * was applied and the next start tries again.
 */
function applyCaps(home: string, caps: Caps, given: Caps | undefined, shipped: (Budgets | undefined)[]) {
  const now = loadActivation(home, "activation.yml").budgets;
  const lines: string[] = [];
  const notes: string[] = [];
  const mine: Caps = {};
  const set: Caps = { ...caps };
  for (const cap of Object.keys(caps) as (keyof Caps)[]) {
    if (now[cap] === caps[cap]) continue;
    const untouched = given?.[cap] !== undefined ? [given[cap]] : shipped.map((b) => b?.[cap]);
    if (untouched.includes(now[cap])) {
      Object.assign(mine, { [cap]: caps[cap] });
      lines.push(`activation.yml: ${capText(caps, cap)}`);
    } else {
      // The project's choice stays recognisable: it differs from what a default set.
      if (given?.[cap] === undefined) delete set[cap];
      else Object.assign(set, { [cap]: given[cap] });
      notes.push(`activation.yml: ${cap} stays ${now[cap] ?? "without a cap"}, the project's own choice`);
    }
  }
  try {
    setCaps(home, mine);
  } catch (e) {
    if (!(e instanceof ZodError)) throw e;
    const own = `job_max_usd ${now.job_max_usd}, daily_max_usd ${now.daily_max_usd ?? "none"}`;
    return {
      lines: [],
      notes: [...notes, `activation.yml unchanged: the other caps do not fit the project's own (${own})`],
      set: undefined,
    };
  }
  return { lines, notes, set };
}

/**
 * Answers the open questions the owner has a default for. An event moves only from the class it was shipped with (or
 * the one the previous default gave it): anything else is the project's own choice. `shipped`: the decision policies
 * the home was given, the last one first; `budgets`: the caps it was given, likewise.
 */
export function applyOwnerDefaults(
  source: string,
  home: string,
  text: string | undefined,
  shipped: (DecisionPolicy | undefined)[],
  day: string,
  budgets: (Budgets | undefined)[] = [],
): Followed {
  const { answers, ignored } = parseOwnerDefaults(text);
  const result: Followed = { updated: [], notes: ignored };
  if (!answers.size) return result;
  const questions = loadQuestions(home, source);
  const known = readAnswers(home);
  for (const [id, answer] of answers) {
    const q = questions.find((x) => x.id === id);
    if (!q) {
      result.notes.push(`FACTORY_OWNER_DEFAULTS: there is no kickoff question "${id}"`);
      continue;
    }
    const before = known.get(id);
    if (before && answerSource(home, id) !== OWNER_DEFAULT) continue;
    const lines: string[] = [];
    const optionsOf = (text: string) =>
      [q, ...loadQuestions(source).filter((x) => x.id === id)].map((x) => optionFor(x, text));
    // Also for an answer recorded before answers had caps.
    const caps = optionsOf(answer).find((o) => o?.budgets)?.budgets;
    const set = capsSet(home);
    if (caps && set[id]?.answer !== answer) {
      try {
        const r = applyCaps(home, caps, set[id]?.caps, budgets);
        lines.push(...r.lines);
        result.notes.push(...r.notes);
        if (r.set) {
          mkdirSync(homePaths.state(home), { recursive: true });
          writeFileSync(capsFile(home), JSON.stringify({ ...set, [id]: { answer, caps: r.set } }) + "\n");
        }
      } catch (e) {
        result.notes.push(
          `activation.yml unchanged by "${id}" from FACTORY_OWNER_DEFAULTS: ${(e as Error).message.replace(/\s+/g, " ").slice(0, 200)}`,
        );
      }
    }
    if (before === answer) {
      result.updated.push(...lines);
      continue;
    }
    if (!caps && q.sets_caps)
      result.notes.push(
        `activation.yml unchanged: "${answer}" names no caps of "${id}" (${q.options.map((o) => o.label).join(" | ")})`,
      );
    // A home with its own copy of the questions from before options had a policy: the shipped option's counts.
    const policyOf = (text: string) => optionsOf(text).find((o) => o?.policy)?.policy;
    const policy = policyOf(answer);
    if (policy) {
      const now = loadDecisionPolicy(home, "decisions.yml");
      const given = before ? policyOf(before) : undefined;
      const classes: Record<string, DecisionClass> = {};
      for (const [event, to] of Object.entries(policy)) {
        const mine = classOf(now, event);
        if (mine === to) continue;
        // What the previous default set counts, else what the factory shipped.
        const untouched = given?.[event] ?? shipped.map((p) => classOf(p, event)).find(Boolean);
        if (!mine || mine === untouched) {
          classes[event] = to;
          lines.push(`decisions.yml: ${event} (${to})`);
        } else result.notes.push(`decisions.yml: ${event} stays "${mine}", the project's own choice`);
      }
      try {
        setEventClasses(home, classes, `Owner's default for every project: ${answer}`);
      } catch (e) {
        result.notes.push(`${id} from FACTORY_OWNER_DEFAULTS was refused: ${(e as Error).message}`);
        continue;
      }
    } else if (q.options.some((o) => o.policy))
      result.notes.push(
        `decisions.yml unchanged: "${answer}" is none of the options of "${id}" (${q.options.map((o) => o.label).join(" | ")})`,
      );
    recordAnswer(home, q, answer, OWNER_DEFAULT, day);
    result.updated.push(...lines, `kickoff.md: ${id} (${OWNER_DEFAULT})`);
  }
  return result;
}

/** Brings a home up to the factory's newest defaults (refreshHome), then to the owner's. */
export function followDefaults(
  source: string,
  home: string,
  ownerDefaults: string | undefined,
  day: string,
): Followed {
  // refreshHome replaces what the home was last given, so that is read first.
  const last = join(homePaths.state(home), "defaults");
  const load = <T>(read: () => T): T | undefined => {
    try {
      return read();
    } catch {
      return undefined; // not there, or from another version
    }
  };
  const policy = (dir: string) => load(() => loadDecisionPolicy(dir, "decisions.yml"));
  const caps = (dir: string) => load(() => loadActivation(dir, "activation.yml").budgets);
  const given = policy(last);
  const givenCaps = caps(last);
  const updated = refreshHome(source, home);
  try {
    const own = applyOwnerDefaults(source, home, ownerDefaults, [given, policy(source)], day, [
      givenCaps,
      caps(source),
    ]);
    return { updated: [...updated, ...own.updated], notes: own.notes };
  } catch (e) {
    // A file of the home that does not load: the command that needs it says what is wrong with it.
    return { updated, notes: [`FACTORY_OWNER_DEFAULTS not applied: ${(e as Error).message.slice(0, 300)}`] };
  }
}
