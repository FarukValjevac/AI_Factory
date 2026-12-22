// `factory decide a.json b.json` (#253, #392): several open cards in one Telegram message, each answer logged.
import type { Card, DecisionResult } from "./card.js";
import { logDecision } from "./log.js";
import { closeQuestion, openQuestion } from "../watchdog/watchdog.js";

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
