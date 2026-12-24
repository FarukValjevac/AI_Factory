import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  addNote,
  dueFindings,
  isBug,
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
      { at, kind: "guard_crashed", what: "secret-shop" },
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
  const words = ["blue-shop", "acme", "AI_Factory", "root", "x-1", "red-kite-api", "zenit-api", "web-app"];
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
    "BlueShop hangs",
    "two blueshops",
    "key AKIAIOSFODNN7EXAMPLE",
    "password=hunter2",
    "cwd:/home/x/project",
    "[/srv/x/y]",
    "in ~/clients",
    "in $HOME/x",
    "shop.example.ch is down",
    "customer.internal is down",
    "localhost:3000 is taken",
    "fe80::1 is down",
    "x-1 hangs",
    "In Red Kite the gate hangs",
    "In Zenit the gate hangs",
    "same as in some/shop#12",
  ])("keeps back: %s", (text) => {
    expect(privateDetails(text, words)).not.toEqual([]);
  });

  it.each([
    "A helper that never started keeps its place reserved. `guard-implementers.mjs` waits 3 hours.",
    "See FarukValjevac/AI_Factory: the factory asks root twice, in src/jobs and `package.json`.",
    "Run /factory:run and/or `npm run check`, e.g. in Node.js 22; it takes 3:10 minutes (99.5 %).",
    "The web page of an app calls the api.",
    "`refused_plan_usage` ends the job; version 1.3.1 did not.",
  ])("lets pass: %s", (text) => {
    expect(privateDetails(text, words)).toEqual([]);
  });
});

describe("isBug", () => {
  it("is an error of our own code, not of the input or the network", () => {
    expect(isBug(new TypeError("x is undefined"))).toBe(true);
    expect(isBug(new Error("No such file"))).toBe(false);
    expect(isBug(Object.assign(new TypeError("Unknown option"), { code: "ERR_PARSE_ARGS" }))).toBe(false);
    expect(isBug(new TypeError("fetch failed", { cause: new Error("offline") }))).toBe(false);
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
      `#!/bin/sh\necho "$*" >> "${dir}/log"\n[ -f "${dir}/offline" ] && exit 1\n` +
        `case "$*" in *"title="*) echo '{"number":12}';; *) cat "${dir}/issues" 2>/dev/null || echo '[[]]';; esac\n`,
      { mode: 0o755 },
    );
    const run = (...args: string[]) => command({}, "findings", ...args);
    const command = (env: Record<string, string>, ...args: string[]) => {
      const r = spawnSync(process.execPath, [cli, "--project", project, ...args], {
        encoding: "utf8",
        timeout: 20_000,
        env: {
          PATH: `${dir}:${process.env.PATH}`,
          HOME: dir,
          FACTORY_HOME: home,
          FACTORY_HOMES: join(dir, "h"),
          ...env,
        },
      });
      return { status: r.status, out: r.stdout, err: r.stderr };
    };
    const posted = () =>
      spawnSync("grep", ["-c", "title=", join(dir, "log")], { encoding: "utf8" }).stdout.trim();
    return { dir, project, run, command, posted };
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
    const { run, command, posted } = setUp("ask");
    const publish = ["publish", "guard_crashed:guard-main"];
    const asked = run(...publish);
    expect(asked.status).toBe(3);
    const code = /--approved (\w+)/.exec((JSON.parse(asked.out) as { hint: string }).hint)![1]!;
    expect(run(...publish, "--approved", "yes").status).toBe(3);
    // Nobody watches a headless job: it cannot have asked.
    expect(command({ FACTORY_HEADLESS: "1" }, "findings", ...publish, "--approved", code).status).toBe(3);
    expect(posted()).toBe("0");
    expect(run(...publish, "--approved", code).status).toBe(0);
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
    expect(run("publish", note!.id, "--title", "The gate hangs", "--body-file", body).status).toBe(2);
    expect(run("publish", "blue-shop", "--title", "The gate hangs", "--body-file", body).status).toBe(2);
    expect(posted()).toBe("1");
  });

  it(
    "stops at three a week from all projects, links an open one, and keeps it without access",
    { timeout: 60_000 },
    () => {
      addNote(home, { kind: "guard_crashed", what: "guard-main" });
      const { dir, run, posted } = setUp("fyi");
      const publish = () => run("publish", "guard_crashed:guard-main");
      const issue = (number: number, id: string) => ({
        number,
        created_at: new Date().toISOString(),
        body: issueBody({ id, title: "t", body: "b" }),
      });
      writeFileSync(join(dir, "offline"), "");
      expect(publish().status).toBe(1);
      rmSync(join(dir, "offline"));
      writeFileSync(join(dir, "issues"), JSON.stringify([[issue(1, "a"), issue(2, "b"), issue(3, "own:1")]]));
      expect(publish().status).toBe(9);
      expect(run().out).toContain("guard_crashed:guard-main");
      writeFileSync(join(dir, "issues"), JSON.stringify([[issue(4, "guard_crashed:guard-main")]]));
      expect(JSON.parse(publish().out)).toEqual({ status: "already_reported", issue: 4 });
      expect(posted()).toBe("0");
    },
  );

  it("is named when work starts, only when there is something", { timeout: 60_000 }, () => {
    const { project, command } = setUp("fyi");
    spawnSync("git", ["-C", project, "remote", "add", "origin", "https://github.com/acme/blue-shop.git"]);
    const work = () => command({}, "work").out;
    expect(work()).toBe("No open issues to work on.\n");
    addNote(home, { kind: "guard_crashed", what: "guard-main" });
    expect(work()).toContain("1 problem(s) of the factory itself keep coming back");
  });

  it("hears from the gate about a check that passes only the second time", { timeout: 60_000 }, () => {
    const { dir, project, command } = setUp("fyi");
    const git = (...a: string[]) => spawnSync("git", ["-C", project, ...a]);
    const once = join(dir, "once");
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({ scripts: { test: `test -f ${once} || { touch ${once}; exit 1; }` } }),
    );
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "x");
    writeFileSync(join(home, "activation.yml"), readFileSync("factory/activation.yml", "utf8"));
    const kinds = () => readFileSync(join(home, "state", "friction.jsonl"), "utf8").match(/"kind":"\w+"/g);
    expect(command({}, "gate", "7", "1").status).toBe(0);
    expect(kinds()).toEqual(['"kind":"gate_second_run"']);
    expect(command({}, "gate", "7", "1").status).toBe(0);
    expect(kinds()).toHaveLength(1);
  });

  it("does not take a mistyped flag for a crash", { timeout: 60_000 }, () => {
    const { command } = setUp("fyi");
    expect(command({}, "gate", "--nope").status).toBe(1);
    expect(dueFindings(home, new Date())).toEqual([]);
    mkdirSync(join(home, "state"), { recursive: true });
    writeFileSync(join(home, "state", "findings.json"), "{}");
    expect(command({}, "findings").status).toBe(0);
  });
});
