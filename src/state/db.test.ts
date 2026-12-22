import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stateDb } from "../projects/home.js";
import { backupState, importHome, openState, summary } from "./db.js";

function home(): string {
  const h = mkdtempSync(join(tmpdir(), "state-"));
  mkdirSync(join(h, "runs"));
  mkdirSync(join(h, "decision-log"));
  writeFileSync(
    join(h, "runs", "ledger.jsonl"),
    [
      { day: "2026-01-02", issue: 7, costUsd: 1.5, status: "done" },
      { day: "2026-01-03", issue: 8, costUsd: 0.25, status: "paused" },
    ]
      .map((e) => JSON.stringify(e))
      .join("\n") + "\n",
  );
  writeFileSync(
    join(h, "decision-log", "0001-merge-it.md"),
    "# 0001: Merge it?\n\n- Event: `merge`\n- Outcome: Chose **A) Yes**\n- Decided by: nobody, via telegram\n- At: 2026-01-02T10:00:00Z\n",
  );
  return h;
}

describe("state database", () => {
  it("lives next to the homes, outside any project, unless FACTORY_DB says otherwise", () => {
    expect(stateDb({ FACTORY_HOMES: "/s/ai-factory/projects" })).toBe("/s/ai-factory/factory.db");
    expect(stateDb({ FACTORY_DB: "/x/f.db" })).toBe("/x/f.db");
  });

  it("imports a home's ledger and decision log once, however often it runs", () => {
    const db = openState(":memory:");
    const h = home();
    expect(importHome(db, "app", "me/app", h)).toEqual({ jobs: 2, decisions: 1 });
    expect(importHome(db, "app", "me/app", h)).toEqual({ jobs: 0, decisions: 0 });
    expect(db.prepare("SELECT event, outcome FROM decisions").get()).toEqual({
      event: "merge",
      outcome: "Chose **A) Yes**",
    });
    expect(summary(db)).toEqual([
      { project: "app", queued: 0, running: 0, finished: 2, cost_usd: 1.75, decisions: 1 },
    ]);
  });

  it("backs up to a new file and refuses to overwrite one", () => {
    const dir = mkdtempSync(join(tmpdir(), "state-"));
    const db = openState(join(dir, "factory.db"));
    importHome(db, "app", "me/app", home());
    const copy = join(dir, "backup", "copy.db");
    backupState(db, copy);
    expect(existsSync(copy)).toBe(true);
    expect(summary(openState(copy))[0]).toMatchObject({ project: "app", finished: 2 });
    expect(() => backupState(db, copy)).toThrow(/exists/);
  });
});
