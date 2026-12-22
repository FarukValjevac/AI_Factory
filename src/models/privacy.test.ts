import { describe, expect, it } from "vitest";
import { sensitive } from "./privacy.js";

// Built at runtime so the secret scan does not flag the fixtures.
const fill = (n: number) => "a1B2c3D4e5".repeat(10).slice(0, n);

describe("sensitive", () => {
  it.each([
    ["an OpenRouter key", `key: ${"sk-" + "or-v1-" + fill(40)}`],
    ["a GitHub token", `use ${"gh" + "p_" + fill(36)} for the API`],
    ["a fine-grained GitHub token", "github_" + "pat_" + fill(40)],
    ["an AWS key id", "AKIA" + "ABCDEFGHIJKLMNOP"],
    ["a Google API key", "AIza" + fill(35)],
    ["a Slack token", "xox" + "b-" + fill(20)],
    ["a Telegram bot token", "123456789:" + fill(35)],
    ["a JWT", "eyJ" + fill(20) + ".eyJ" + fill(20) + "." + fill(10)],
    ["a private key", "-----BEGIN " + "RSA PRIVATE KEY-----\nMIIE..."],
    ["a password assignment", "DB_PASSWORD=" + fill(12)],
    ["an api_key in JSON", `{"api_key": "${fill(24)}"}`],
  ])("flags %s as a secret", (_why, text) => {
    expect(sensitive(text)).toBe("secret");
  });

  it.each([
    ["a fenced block", "Fix this:\n```\nanything\n```"],
    ["a TypeScript import", 'import { z } from "zod";'],
    ["a TypeScript function", "export function add(a: number, b: number) {\n  return a + b;\n}"],
    ["an arrow function", "const add = (a, b) => a + b"],
    ["a Python function", "def total(items):\n    return sum(items)"],
    ["a Python class", "class Expense(Base):\n    amount = 0"],
    ["SQL", "SELECT id, amount FROM expenses WHERE group_id = 4"],
    ["a C include", "#include <stdio.h>"],
    ["a statement in prose", "the bug is in this line: total += item.amount;"],
  ])("flags %s as code", (_why, text) => {
    expect(sensitive(text)).toBe("code");
  });

  it.each([
    ["an absolute path", "the log is at /Users/someone/app/logs/today.txt"],
    ["a home path", "read ~/.config/ai-factory first"],
    ["a relative source file", "see src/models/router.ts for details"],
    ["a dotted relative path", "run ./scripts/setup now"],
  ])("flags %s as a path", (_why, text) => {
    expect(sensitive(text)).toBe("path");
  });

  it.each([
    ["a plain sentence", "Summarise the meeting notes in three bullet points."],
    ["a translation request", "Translate into German: Your expense was added."],
    ["words that sound like code", "Write a function that adds two numbers and a class for expenses."],
    ["a link", "The pricing is on https://openrouter.ai/models/pricing today."],
    ["slashes in prose", "Use and/or carefully; speed in km/h. Send /status to the bot."],
    ["a product name with a dot", "We build it with Node.js and React."],
    ["numbers and punctuation", "It costs $5 per day (about 4.60 EUR): fine?"],
  ])("lets %s through", (_why, text) => {
    expect(sensitive(text)).toBeUndefined();
  });
});
