import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Card, CardSchema } from "./card.js";
import { logDecision, slugify } from "./log.js";

const card: Card = CardSchema.parse({
  event: "new_dependency",
  title: "Add zod-to-json-schema?",
  context: "Needed to publish the card schema.",
  options: [{ label: "Yes" }, { label: "No", detail: "write it by hand" }],
  recommended: 0,
});

describe("logDecision", () => {
  it("writes numbered files with the outcome", () => {
    const root = mkdtempSync(join(tmpdir(), "factory-log-"));
    const first = logDecision(root, card, {
      status: "answered",
      option: "Yes",
      index: 0,
      by: 42,
      at: "2026-12-18T10:00:00Z",
    });
    const second = logDecision(root, card, {
      status: "paused",
      reason: "timeout",
      at: "2026-12-18T11:00:00Z",
    });
    expect(first).toBe("docs/decisions/0001-add-zod-to-json-schema.md");
    expect(second).toBe("docs/decisions/0002-add-zod-to-json-schema.md");
    const text = readFileSync(join(root, first), "utf8");
    expect(text).toContain("Chose **A) Yes** (the recommendation)");
    expect(text).toContain("Decided by: owner (user 42), via telegram");
    expect(readFileSync(join(root, second), "utf8")).toContain("no option was picked");
  });

  it("records discuss replies and postponements", () => {
    const root = mkdtempSync(join(tmpdir(), "factory-log-"));
    const d = logDecision(root, card, { status: "discuss", text: "why?", by: 42, at: "t" }, "session");
    expect(readFileSync(join(root, d), "utf8")).toMatch(/Asked to discuss: "why\?"[\s\S]*via session/);
  });
});

describe("slugify", () => {
  it("makes safe file names", () => {
    expect(slugify("Use Redis? (yes/no)")).toBe("use-redis-yes-no");
    expect(slugify("!!!")).toBe("decision");
  });
});
