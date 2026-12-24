// An owner's answers for every project: FACTORY_OWNER_DEFAULTS="<question id>=<answer>; <question id>=<answer>"
// answers kickoff questions, so they are not asked again in each project. A project that is already set up follows too,
// as long as it never answered the question itself; what it changed on its own stays.
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type DecisionClass,
  type DecisionPolicy,
  loadDecisionPolicy,
  setEventClasses,
} from "../decisions/policy.js";
import { home as homePaths } from "../projects/home.js";
import { refreshHome } from "../plugin/refresh.js";
import { answerSource, loadQuestions, optionFor, readAnswers, recordAnswer } from "./kickoff.js";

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
    const answer = part.slice(at + 1).trim();
    if (at > 0 && id && answer) answers.set(id, answer);
    else ignored.push(`FACTORY_OWNER_DEFAULTS: "${part}" is not <question id>=<answer>`);
  }
  return { answers, ignored };
}

/** An event's class, and why the owner is asked. */
function entryOf(policy: DecisionPolicy | undefined, event: string) {
  for (const cls of ["ask", "fyi", "never"] as const) {
    const entry = policy?.[cls].find((e) => e.event === event);
    if (entry) return { cls, why: "why" in entry ? entry.why : undefined };
  }
  return undefined;
}

/**
 * Answers the open questions the owner has a default for. An event moves only from the class it was shipped with (or
 * the one the previous default gave it): anything else is the project's own choice. `shipped`: the decision policies
 * the home was given, the last one first.
 */
export function applyOwnerDefaults(
  source: string,
  home: string,
  text: string | undefined,
  shipped: (DecisionPolicy | undefined)[],
  day: string,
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
    if (before === answer || (before && answerSource(home, id) !== OWNER_DEFAULT)) continue;
    const lines: string[] = [];
    const policy = optionFor(q, answer)?.policy;
    if (policy) {
      const now = loadDecisionPolicy(home, "decisions.yml");
      const given = before ? optionFor(q, before) : undefined;
      const classes: Record<string, DecisionClass> = {};
      for (const [event, to] of Object.entries(policy)) {
        const mine = entryOf(now, event);
        if (mine?.cls === to) continue;
        const was = shipped.map((p) => entryOf(p, event)).find(Boolean);
        const untouched =
          !mine ||
          (mine.cls === was?.cls && mine.why === was.why) ||
          (mine.cls === given?.policy?.[event] &&
            (mine.why === undefined || mine.why === reasonFor(given.label)));
        if (untouched) {
          classes[event] = to;
          lines.push(`decisions.yml: ${event} (${to})`);
        } else result.notes.push(`decisions.yml: ${event} stays "${mine.cls}", the project's own choice`);
      }
      try {
        setEventClasses(home, classes, reasonFor(answer));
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

const reasonFor = (answer: string) => `Owner's default for every project: ${answer}`;

/** Brings a home up to the factory's newest defaults (refreshHome), then to the owner's. */
export function followDefaults(
  source: string,
  home: string,
  ownerDefaults: string | undefined,
  day: string,
): Followed {
  // refreshHome replaces what the home was last given, so that is read first.
  const last = join(homePaths.state(home), "defaults");
  const load = (dir: string) => {
    try {
      return existsSync(join(dir, "decisions.yml")) ? loadDecisionPolicy(dir, "decisions.yml") : undefined;
    } catch {
      return undefined;
    }
  };
  const given = load(last);
  const updated = refreshHome(source, home);
  try {
    const own = applyOwnerDefaults(source, home, ownerDefaults, [given, load(source)], day);
    return { updated: [...updated, ...own.updated], notes: own.notes };
  } catch (e) {
    // A file of the home that does not load: the command that needs it says what is wrong with it.
    return { updated, notes: [`FACTORY_OWNER_DEFAULTS not applied: ${(e as Error).message.slice(0, 300)}`] };
  }
}
