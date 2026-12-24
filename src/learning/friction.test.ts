import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  addNote,
  dueFindings,
  issueBody,
  leftThisWeek,
  markHandled,
  ownNotes,
  privateDetails,
  reported,
} from "./friction.js";

let home: string;
const now = new Date("2026-12-24T12:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "friction-"));
  writeFileSync(join(home, "activation.yml"), "");
});

describe("findings from notes", () => {
  it("finds what repeats, and nothing before that", () => {
    addNote(home, { kind: "gate_slow" }, now);
    addNote(home, { kind: "gate_slow" }, now);
    expect(dueFindings(home, now)).toEqual([]);
    addNote(home, { kind: "gate_slow" }, now);
    expect(dueFindings(home, now).map((f) => f.id)).toEqual(["gate_slow"]);
  });

  it("counts each guard and command for itself, and a crash at once", () => {
    addNote(home, { kind: "guard_crashed", what: "guard-main" }, now);
    addNote(home, { kind: "command_crashed", what: "gate" }, now);
    expect(dueFindings(home, now).map((f) => f.title)).toEqual([
      "The guard guard-main crashes",
      "The command gate crashes",
    ]);
  });

  it("forgets old notes and those handled already", () => {
    for (let i = 0; i < 3; i++) addNote(home, { kind: "gate_slow" }, daysAgo(40));
    expect(dueFindings(home, now)).toEqual([]);
    addNote(home, { kind: "guard_crashed", what: "guard-main" }, daysAgo(2));
    markHandled(home, "guard_crashed:guard-main", undefined, daysAgo(1));
    expect(dueFindings(home, now)).toEqual([]);
    addNote(home, { kind: "guard_crashed", what: "guard-main" }, now);
    expect(dueFindings(home, now)).toHaveLength(1);
  });

  it("puts nothing into an issue that the code did not write", () => {
    mkdirSync(join(home, "state"), { recursive: true });
    const at = now.toISOString();
    for (const note of [
      { at, kind: "guard_crashed", what: "Secret Shop" },
      {
        at,
        kind: "guard_crashed",
        what: "guard-main",
        version: "1.0.0 for Secret Shop",
        text: "Secret Shop",
      },
      { at, kind: "made_up", what: "secret-shop" },
    ])
      appendFileSync(join(home, "state", "friction.jsonl"), JSON.stringify(note) + "\n");
    appendFileSync(join(home, "state", "friction.jsonl"), '{"cut off');
    const found = dueFindings(home, now);
    expect(found).toHaveLength(1);
    expect(JSON.stringify(found) + issueBody(found[0]!)).not.toMatch(/secret/i);
  });

  it("allows three issues in seven days; dropped ones do not count", () => {
    markHandled(home, "a", 1, daysAgo(8));
    markHandled(home, "b", 2, daysAgo(6));
    markHandled(home, "c", undefined, daysAgo(1));
    expect(leftThisWeek(home, now)).toBe(2);
    markHandled(home, "d", 3, now);
    markHandled(home, "e", 4, now);
    expect(leftThisWeek(home, now)).toBe(0);
  });

  it("knows the open issue of the same finding", () => {
    const body = issueBody({ id: "gate_slow", title: "t", body: "b" });
    expect(reported("gate_slow", [{ number: 7, body: body.replace(/\n/g, "\r\n") }])).toBe(7);
    expect(reported("gate", [{ number: 7, body }])).toBeUndefined();
  });

  it("keeps notes only in a factory home", () => {
    const other = mkdtempSync(join(tmpdir(), "no-home-"));
    addNote(other, { kind: "guard_crashed", what: "guard-main" }, now);
    expect(dueFindings(other, now)).toEqual([]);
  });
});

describe("privateDetails", () => {
  const words = ["blue-shop", "acme", "AI_Factory", "root"];
  it.each([
    "The gate failed in Blue Shop",
    "The gate failed in blue_shop twice",
    "acme's checks are slow",
    "mail me: a.b@example.com",
    "see https://example.com/x",
    "see shop.example.com",
    "server 10.0.0.12 was down",
    "in /home/someone/project it failed",
    "in ~/projects/x it failed",
    "token ghp_abc was refused",
    "id a1b2c3d4e5f6a1b2c3d4e5f6 failed",
  ])("keeps back: %s", (text) => {
    expect(privateDetails(text, words)).not.toEqual([]);
  });

  it.each([
    "A helper that never started keeps its place reserved. `guard-implementers.mjs` waits 3 hours.",
    "See FarukValjevac/AI_Factory: the factory asks root twice, in src/jobs and `package.json`.",
    "`refused_plan_usage` ends the job; version 1.3.1 did not.",
  ])("lets pass: %s", (text) => {
    expect(privateDetails(text, words)).toEqual([]);
  });
});

describe("factory findings", () => {
  const cli = resolve("factory/bin/factory.mjs");
  const setUp = (policy: "ask" | "fyi") => {
    const dir = mkdtempSync(join(tmpdir(), "findings-cli-"));
    const project = join(dir, "blue-shop");
    spawnSync("git", ["init", "-q", project]);
    const policyText = readFileSync("factory/decisions.yml", "utf8");
    writeFileSync(
      join(home, "decisions.yml"),
      policy === "ask"
        ? policyText
        : policyText
            .replace(/ {2}- event: publish_finding\n.*\n/, "")
            .replace("fyi:\n", "fyi:\n  - event: publish_finding\n"),
    );
    writeFileSync(
      join(dir, "gh"),
      `#!/bin/sh\necho "$*" >> "${dir}/log"\ncase "$*" in *"title="*) echo '{"number":12}';; *) echo '[[]]';; esac\n`,
      { mode: 0o755 },
    );
    const run = (...args: string[]) => {
      const r = spawnSync(process.execPath, [cli, "--project", project, "findings", ...args], {
        encoding: "utf8",
        timeout: 20_000,
        env: {
          PATH: `${dir}:${process.env.PATH}`,
          HOME: dir,
          FACTORY_HOME: home,
          FACTORY_HOMES: join(dir, "h"),
        },
      });
      return { status: r.status, out: r.stdout, err: r.stderr };
    };
    const posted = () =>
      spawnSync("grep", ["-c", "title=", join(dir, "log")], { encoding: "utf8" }).stdout.trim();
    return { dir, run, posted };
  };

  it("publishes one with the owner's consent, once", { timeout: 60_000 }, () => {
    addNote(home, { kind: "guard_crashed", what: "guard-main" });
    const { run, posted } = setUp("fyi");
    expect(run().out).toContain("guard_crashed:guard-main");
    expect(JSON.parse(run("publish", "guard_crashed:guard-main").out)).toEqual({
      status: "published",
      issue: 12,
    });
    expect(run().out).toContain("Nothing keeps coming back.");
    expect(run("publish", "guard_crashed:guard-main").status).toBe(2);
    expect(posted()).toBe("1");
  });

  it("asks the owner where that is the setting", { timeout: 60_000 }, () => {
    addNote(home, { kind: "guard_crashed", what: "guard-main" });
    const { run, posted } = setUp("ask");
    const asked = run("publish", "guard_crashed:guard-main");
    expect(asked.status).toBe(3);
    expect(JSON.parse(asked.out)).toMatchObject({ status: "ask_owner" });
    expect(run("publish", "guard_crashed:guard-main", "--approved").status).toBe(0);
    expect(posted()).toBe("1");
  });

  it("keeps the project's name and the Lead's own notes in the home", { timeout: 60_000 }, () => {
    const { dir, run, posted } = setUp("fyi");
    run("note", "the", "gate", "hung", "in", "Blue Shop");
    const [note] = ownNotes(home, new Date());
    expect(run().out).toContain(`${note!.id}: the gate hung in Blue Shop`);
    const body = join(dir, "body.md");
    writeFileSync(body, "The gate hung in Blue Shop.");
    const kept = run("publish", note!.id, "--title", "The gate hangs", "--body-file", body);
    expect(kept.status).toBe(8);
    expect(run().out).toContain(note!.id);
    writeFileSync(body, "The gate hangs when a check starts a server.");
    expect(run("publish", note!.id, "--title", "The gate hangs", "--body-file", body).status).toBe(0);
    expect(run().out).not.toContain(note!.id);
    expect(posted()).toBe("1");
  });
});
