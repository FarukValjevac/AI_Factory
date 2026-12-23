import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Card, DecisionResult } from "./card.js";

const LETTERS = ["A", "B", "C", "D"];

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 50) || "decision"
  );
}

function outcome(card: Card, r: DecisionResult): string {
  switch (r.status) {
    case "answered":
      return `Chose **${LETTERS[r.index]}) ${r.option}**${r.index === card.recommended ? " (the recommendation)" : ""}`;
    case "discuss":
      return `Asked to discuss: "${r.text.replace(/\n/g, " ")}"`;
    case "later":
      return "Postponed by the owner; work paused";
    case "paused":
      return "No answer before the timeout; work paused (no option was picked)";
  }
}

/**
 * Writes decision-log/NNNN-<slug>.md in the project's factory home and returns its path. Never in the project:
 * the log names the owner's channel and user id (lesson 42).
 */
export function logDecision(home: string, card: Card, result: DecisionResult, channel = "telegram"): string {
  const dir = join(home, "decision-log");
  mkdirSync(dir, { recursive: true });
  const next =
    readdirSync(dir)
      .map((f) => Number(f.slice(0, 4)))
      .filter(Number.isFinite)
      .reduce((a, b) => Math.max(a, b), 0) + 1;
  const file = `${String(next).padStart(4, "0")}-${slugify(card.title)}.md`;
  const by = !("by" in result)
    ? "nobody"
    : result.by === "factory"
      ? "the factory, not the owner"
      : `owner (user ${result.by})`;
  const lines = [
    `# ${String(next).padStart(4, "0")}: ${card.title}`,
    "",
    `- Event: \`${card.event}\``,
    `- Outcome: ${outcome(card, result)}`,
    `- Decided by: ${by}, via ${channel}`,
    `- At: ${result.at}`,
    "",
    "## Context",
    "",
    card.context,
    "",
    "## Options",
    "",
    ...card.options.map(
      (o, i) =>
        `- ${LETTERS[i]}) ${o.label}${o.detail ? `: ${o.detail}` : ""}${i === card.recommended ? " (recommended)" : ""}`,
    ),
    ...(card.links?.length ? ["", "## Links", "", ...card.links.map((l) => `- [${l.label}](${l.url})`)] : []),
    "",
  ];
  writeFileSync(join(dir, file), lines.join("\n"));
  return join(dir, file);
}
