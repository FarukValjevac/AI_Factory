import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ownerApprovedMerge } from "../jobs/gate.js";
import { type Card, CardSchema } from "./card.js";
import { decideItself } from "./decide.js";

const card = (over: Partial<Card> = {}): Card =>
  CardSchema.parse({
    event: "escalation",
    title: "PR #12: review cap reached",
    context: "Round 3 found one more bug.",
    options: [{ label: "Merge as is" }, { label: "Fix and review again" }],
    recommended: 1,
    owner_needed: false,
    ...over,
  });
const home = () => mkdtempSync(join(tmpdir(), "factory-decide-"));
const now = new Date("2026-12-24T03:00:00Z");

describe("decideItself", () => {
  it("takes the recommended option and never calls it the owner's", () => {
    const h = home();
    const r = decideItself(h, card(), "12", now);
    expect(r).toMatchObject({ status: "answered", option: "Fix and review again", index: 1, by: "factory" });
    const log = readFileSync(r!.log, "utf8");
    expect(log).toContain("- Decided by: the factory, not the owner, via job 12");
    expect(log).not.toMatch(/Decided by: owner/);
  });

  it("is never the owner's approval of a merge", () => {
    const h = home();
    decideItself(
      h,
      card({ event: "merge_to_main", options: [{ label: "Merge" }], recommended: 0 }),
      "12",
      now,
    );
    expect(ownerApprovedMerge(join(h, "decision-log"), 12)).toBe(false);
  });

  it("leaves the card to the owner when only they can answer or nothing is recommended", () => {
    expect(decideItself(home(), card({ owner_needed: "needs a real key" }), "12", now)).toBeUndefined();
    expect(decideItself(home(), card({ recommended: undefined }), "12", now)).toBeUndefined();
  });

  it("stops answering its own escalations after three in one job", () => {
    const h = home();
    for (let i = 0; i < 3; i++) expect(decideItself(h, card(), "12", now)).toBeDefined();
    expect(decideItself(h, card(), "12", now)).toBeUndefined();
    expect(decideItself(h, card(), "13", now)).toBeDefined();
    expect(decideItself(h, card({ event: "architecture_choice" }), "12", now)).toBeDefined();
  });
});
