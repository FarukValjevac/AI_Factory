// `factory decide a.json b.json` (#253, #392): several open cards in one Telegram message, each answer logged.
import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Card, DecisionResult } from "./card.js";
import { logDecision } from "./log.js";
import { closeQuestion, openQuestion } from "../watchdog/watchdog.js";

export const OWNER_NEEDED_HINT =
  "a technical card says whether only the owner can answer: add owner_needed: false, or the reason (the recommended " +
  "option lowers security, touches secrets or a protection rule, or needs the owner's account, key or money)";

/** A job that is stuck this often gets the owner, however good its recommendation. */
const MAX_OWN_ESCALATIONS = 3;

/**
 * The factory's own answer to a technical question the policy hands to it, logged as such; undefined when the owner
 * must answer after all: only they can, nothing is recommended, or the job keeps escalating.
 */
export function decideItself(home: string, card: Card, job: string, now: Date) {
  if (card.owner_needed || card.recommended === undefined) return undefined;
  const channel = `job ${job}`;
  const dir = join(home, "decision-log");
  const own = existsSync(dir)
    ? globSync("*.md", { cwd: dir })
        .map((f) => readFileSync(join(dir, f), "utf8"))
        .filter(
          (t) =>
            t.includes("- Event: `escalation`") && t.includes(`the factory, not the owner, via ${channel}\n`),
        )
    : [];
  if (card.event === "escalation" && own.length >= MAX_OWN_ESCALATIONS) return undefined;
  const result = {
    status: "answered" as const,
    option: card.options[card.recommended]!.label,
    index: card.recommended,
    by: "factory" as const,
    at: now.toISOString(),
  };
  return { ...result, event: card.event, title: card.title, log: logDecision(home, card, result, channel) };
}

export async function decideBatch(
  home: string,
  cards: Card[],
  classes: { timeoutMinutes: number }[],
  ask: (cards: Card[], timeoutMinutes: number) => Promise<DecisionResult[]>,
) {
  // While the cards wait, the watchdog knows the job waits for the owner, not that it is stuck.
  const question = openQuestion(home, `${cards.length} decisions`, new Date());
  let results;
  try {
    results = await ask(cards, Math.min(...classes.map((c) => c.timeoutMinutes)));
  } finally {
    closeQuestion(question);
  }
  return cards.map((card, i) => {
    const result = results[i]!;
    return {
      ...result,
      event: card.event,
      title: card.title,
      log: logDecision(home, card, result, "telegram"),
    };
  });
}
