import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkCache,
  checkCap,
  checkCollisions,
  checkDied,
  checkFinished,
  checkLoop,
  checkQuestions,
  checkStuck,
  closeQuestion,
  findingHtml,
  freshFindings,
  jobsText,
  loadWatchState,
  openQuestion,
  readJobs,
  readQuestions,
  RUN_MARKER,
  saveWatchState,
  scanLog,
  wakeLine,
  watch,
  type Job,
  type OpenPull,
} from "./watchdog.js";

// A sanitized slice of a real job's attempt log (claude stream-json): 40 tool calls, Opus, with cache reads.
const LOG = readFileSync(join(import.meta.dirname, "__fixtures__", "job-attempt.jsonl"), "utf8");
// Real `gh pr list --json number,baseRefName,files` output (three of this repo's pull requests).
const PULLS = JSON.parse(
  readFileSync(join(import.meta.dirname, "__fixtures__", "open-pulls.json"), "utf8"),
) as OpenPull[];

const NOW = new Date("2026-12-19T12:00:00Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

function job(over: Partial<Job> = {}): Job {
  const scan = scanLog(LOG);
  return {
    project: "demo",
    repo: "owner/demo",
    runDir: "/homes/demo/runs/23-1",
    marker: { pid: 1, issue: 23, startedAt: minutesAgo(45).toISOString(), capUsd: 15, attempt: 1 },
    alive: true,
    lastActivity: minutesAgo(1),
    spentUsd: scan.costUsd,
    toolCalls: scan.toolCalls,
    calls: scan.calls,
    ...over,
  };
}

/** The fixture with its last tool call repeated `n` more times, as a stuck agent would. */
function withRepeats(n: number): string {
  const lines = LOG.trim().split("\n");
  const last = lines.findLast((l) => l.includes('"tool_use"'))!;
  const extra = Array.from({ length: n }, (_, i) => last.replace(/"id":"toolu_\d+"/, `"id":"toolu_r${i}"`));
  return [...lines, ...extra].join("\n");
}

describe("scanLog", () => {
  it("reads tool calls and spend from a real log that is still being written", () => {
    const s = scanLog(LOG + '\n{"type":"assistant","mess'); // cut-off last line, as mid-write
    expect(s.toolCalls).toHaveLength(40);
    expect(s.toolCalls[0]).toMatch(/^Bash \{"command":"git status/);
    expect(s.ended).toBe(false);
    expect(s.costUsd).toBeGreaterThan(0);
    expect(s.calls.length).toBeGreaterThan(10);
  });

  it("takes Claude Code's total once the attempt has ended", () => {
    const s = scanLog(LOG + '\n{"type":"result","subtype":"success","total_cost_usd":2.5}');
    expect(s.ended).toBe(true);
    expect(s.costUsd).toBe(2.5);
  });
});

describe("checks", () => {
  it("stuck: no log growth for 20 min, unless the job waits for the owner", () => {
    expect(checkStuck(job({ lastActivity: minutesAgo(19) }), NOW, false)).toBeUndefined();
    const f = checkStuck(job({ lastActivity: minutesAgo(25) }), NOW, false);
    expect(f?.kind).toBe("stuck");
    expect(f?.detail).toBe("owner/demo#23 no log activity for 25 min");
    expect(f?.wake).toBe(true);
    expect(checkStuck(job({ lastActivity: minutesAgo(90) }), NOW, true)).toBeUndefined();
  });

  it("died: a marker whose process is gone", () => {
    expect(checkDied(job())).toBeUndefined();
    expect(checkDied(job({ alive: false }))?.kind).toBe("died");
    expect(checkStuck(job({ alive: false, lastActivity: minutesAgo(60) }), NOW, false)).toBeUndefined();
  });

  it("loop: the real log is not a loop; the same call 5 times in the last 40 is", () => {
    expect(checkLoop(job())).toBeUndefined();
    expect(checkLoop(job({ toolCalls: scanLog(withRepeats(3)).toolCalls }))).toBeUndefined(); // 4 in all
    const f = checkLoop(job({ toolCalls: scanLog(withRepeats(4)).toolCalls }));
    expect(f?.kind).toBe("loop");
    expect(f?.detail).toMatch(/^owner\/demo#23 repeated 5x: /);
  });

  it("cap: alert at 80 % of the job's cap", () => {
    expect(checkCap(job({ spentUsd: 11.9 }))).toBeUndefined();
    const f = checkCap(job({ spentUsd: 12 }));
    expect(f?.detail).toBe("owner/demo#23 spent $12.00 of $15.00 (80%)");
    // The real log's spend against a small cap.
    expect(checkCap(job({ marker: { ...job().marker, capUsd: job().spentUsd } }))?.kind).toBe("cap");
  });

  it("cache: the real log reads its cache; a conversation that stops reading it is a break", () => {
    expect(checkCache(job())).toEqual([]);
    const broken = LOG.replace(/"cache_read_input_tokens":\d+/g, '"cache_read_input_tokens":0');
    const f = checkCache(job({ calls: scanLog(broken).calls }));
    expect(f.map((x) => x.detail).sort()).toEqual([
      "owner/demo#23 factory:implementer stopped reading the cache",
      "owner/demo#23 lead stopped reading the cache",
    ]);
  });

  it("collision: two open pull requests into the same branch changing the same file", () => {
    const f = checkCollisions("demo", "owner/demo", PULLS, "main");
    expect(f).toHaveLength(1);
    expect(f[0]!.detail).toBe("owner/demo#179 and owner/demo#183 change factory/bin/factory.mjs");
    // A task pull request into a job branch overlaps the job's pull request by design.
    const nested = PULLS.map((p) => (p.number === 183 ? { ...p, baseRefName: "23-feature" } : p));
    expect(checkCollisions("demo", "owner/demo", nested, "main")).toEqual([]);
    // Task pull requests into the same job branch change the same files: the job merges them in turn.
    const tasks = PULLS.map((p) => ({ ...p, baseRefName: "23-feature" }));
    expect(checkCollisions("demo", "owner/demo", tasks, "main")).toEqual([]);
    // Only the repository's default branch counts, whatever its name.
    expect(checkCollisions("demo", "owner/demo", PULLS, "develop")).toEqual([]);
    // Several pull requests on one file: one alert for the group, not one per pair.
    const four = [140, 141, 142, 143].map((number) => ({
      number,
      baseRefName: "main",
      files: [{ path: "factory/activation.yml" }],
    }));
    expect(checkCollisions("demo", "owner/demo", four, "main").map((f) => f.text)).toEqual([
      "⚔️ demo: owner/demo#140, owner/demo#141, owner/demo#142 and owner/demo#143 all change factory/activation.yml.",
    ]);
  });

  it("questions: one reminder after an hour", () => {
    const q = { id: "1-1.json", title: "Pick a palette", pid: 1 };
    expect(checkQuestions("demo", [{ ...q, at: minutesAgo(59).toISOString() }], NOW)).toEqual([]);
    const [f] = checkQuestions("demo", [{ ...q, at: minutesAgo(61).toISOString() }], NOW);
    expect(f?.text).toBe("❓ demo: “Pick a palette” waits for your answer for 61 min.");
    expect(f?.wake).toBe(false);
  });

  it("finished: new ledger lines wake the session; the first look only records the ledger", () => {
    const ledger = [{ issue: 2, costUsd: 1.5, status: "done" }];
    expect(checkFinished("demo", "owner/demo", ledger, undefined)).toEqual({ findings: [], seen: 1 });
    const r = checkFinished(
      "demo",
      "owner/demo",
      [...ledger, { issue: 23, costUsd: 3.1, status: "done" }],
      1,
    );
    expect(r.seen).toBe(2);
    expect(r.findings.map(wakeLine)).toEqual(["WAKE demo finished owner/demo#23 done $3.10"]);
    expect(r.findings[0]!.telegram).toBe(false); // the job tells the owner itself
  });

  it("finished: an incomplete job wakes the session and says the final pull request is missing", () => {
    const r = checkFinished("demo", "owner/demo", [{ issue: 46, costUsd: 4, status: "incomplete" }], 0);
    expect(r.findings.map(wakeLine)).toEqual(["WAKE demo finished owner/demo#46 incomplete $4.00"]);
    expect(r.findings[0]!.text).toContain("no final pull request");
  });
});

describe("alerts", () => {
  it("each finding is alerted once, across restarts", () => {
    const spool = mkdtempSync(join(tmpdir(), "wd-"));
    const f = checkStuck(job({ lastActivity: minutesAgo(25) }), NOW, false)!;
    const state = loadWatchState(spool);
    expect(freshFindings([f, f], state)).toHaveLength(1);
    saveWatchState(spool, state);
    expect(freshFindings([f], loadWatchState(spool))).toEqual([]);
  });

  it("links owner/repo#n references and escapes HTML", () => {
    const f = checkCollisions("demo", "owner/demo", PULLS, "main")[0]!;
    expect(findingHtml(f)).toContain('<a href="https://github.com/owner/demo/issues/179">owner/demo#179</a>');
  });

  it("/jobs lists running jobs with minutes and spend", () => {
    expect(jobsText([], NOW)).toBe("No job running.");
    const t = jobsText([job({ spentUsd: 3.1 }), job({ alive: false })], NOW);
    expect(t.split("\n")).toHaveLength(1);
    expect(t).toContain("demo · <a href=");
    expect(t).toContain("· 45 min · $3.10 of $15.00 · attempt 1 · last activity 1 min ago");
  });
});

describe("watch over a home", () => {
  function home(): string {
    const h = mkdtempSync(join(tmpdir(), "home-"));
    const run = join(h, "runs", "23-1");
    mkdirSync(run, { recursive: true });
    writeFileSync(
      join(run, RUN_MARKER),
      JSON.stringify({
        pid: 4242,
        issue: 23,
        startedAt: minutesAgo(45).toISOString(),
        capUsd: 0.5,
        attempt: 1,
      }),
    );
    writeFileSync(join(run, "attempt-1.jsonl"), LOG);
    const old = minutesAgo(30);
    utimesSync(join(run, RUN_MARKER), old, old);
    utimesSync(join(run, "attempt-1.jsonl"), old, old);
    writeFileSync(
      join(h, "runs", "ledger.jsonl"),
      JSON.stringify({ issue: 2, costUsd: 1, status: "done" }) + "\n",
    );
    return h;
  }

  it("reads the running job and finds stuck, cap and collisions", () => {
    const h = home();
    const [j] = readJobs(h, "demo", "owner/demo", () => true);
    expect(j?.marker.issue).toBe(23);
    expect(j?.toolCalls).toHaveLength(40);
    const state = { alerted: [], ledger: {} };
    const found = watch([{ name: "demo", repo: "owner/demo", home: h, collisions: true }], state, {
      now: NOW,
      alive: () => true,
      openPulls: () => PULLS,
      defaultBranch: () => "main",
    });
    expect(found.map((f) => f.kind).sort()).toEqual(["cap", "collision", "stuck"]);
    expect(state.ledger).toEqual({ demo: 1 });
    // Without the default branch (GitHub unreadable) the round skips the collision check.
    const again = watch([{ name: "demo", repo: "owner/demo", home: h, collisions: true }], state, {
      now: NOW,
      alive: () => true,
      openPulls: () => PULLS,
      defaultBranch: () => undefined,
    });
    expect(again.map((f) => f.kind)).not.toContain("collision");
  });

  it("an open decision card means waiting, not stuck", () => {
    const h = home();
    const q = openQuestion(h, "Pick a palette", minutesAgo(70), 4242);
    expect(readQuestions(h, () => true)).toHaveLength(1);
    expect(readQuestions(h, () => false)).toEqual([]); // its decide process is gone
    const found = watch(
      [{ name: "demo", repo: "owner/demo", home: h, collisions: false }],
      { alerted: [], ledger: {} },
      {
        now: NOW,
        alive: () => true,
        openPulls: () => undefined,
        defaultBranch: () => "main",
      },
    );
    expect(found.map((f) => f.kind).sort()).toEqual(["cap", "question"]);
    closeQuestion(q);
    expect(readQuestions(h, () => true)).toEqual([]);
  });

  it("a job whose process is gone is reported once as died", () => {
    const found = watch(
      [{ name: "demo", repo: "owner/demo", home: home(), collisions: false }],
      { alerted: [], ledger: {} },
      {
        now: NOW,
        alive: () => false,
        openPulls: () => undefined,
        defaultBranch: () => "main",
      },
    );
    expect(found.map((f) => f.kind)).toEqual(["died"]);
  });
});
