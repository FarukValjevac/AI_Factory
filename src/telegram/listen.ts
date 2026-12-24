// The Telegram hub's loop (`factory listen`): polls the decision bot, spools updates, passes the owner's messages to
// the Claude session, answers /help, /usage, /jobs and /status, runs the watchdog and warns about usage limits. Moved
// out of the CLI (#392); the CLI checks the configuration and starts it.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { type RouteCall, voiceOn } from "../models/router.js";
import type { ChatResult } from "../models/gateway.js";
import type { Telegram } from "./client.js";
import { escapeHtml } from "../decisions/card.js";
import {
  addToInbox,
  classifyIncoming,
  handOver,
  HELP_TEXT,
  isSpooled,
  replaced,
  spoolUpdate,
  loadSaid,
  saveSaid,
  unacked,
  usageAlerts,
  usageSummary,
  writeHeartbeat,
} from "./hub.js";
import { claudePlanUsage } from "../runtimes/claude.js";
import { currentSession, newerBin } from "./session.js";
import { switchedOff } from "./switch.js";
import { FACTORY_VERSION } from "../version.js";
import { parseUsage } from "../usage/plan.js";
import { transcribeVoice, transcriptMessage } from "./voice.js";
import {
  findingHtml,
  freshFindings,
  jobsText,
  loadWatchState,
  type OpenPull,
  readJobs,
  saveWatchState,
  wakeLine,
  watch,
  WATCH_EVERY_MS,
  type WatchProject,
} from "../watchdog/watchdog.js";

export interface ListenDeps {
  tg: Telegram;
  /** The spool folder (spoolDir()). */
  dir: string;
  /** Where `/status` runs the CLI. */
  root: string;
  /** The factory bundle: run for /status, and watched so an update restarts the hub. */
  bin: string;
  /** The registered projects the watchdog and /jobs look at. */
  projects: () => WatchProject[];
  /** Has the owner switched Telegram off since the hub started? */
  off?: () => boolean;
  /** The model call that transcribes voice messages. */
  chat: (call: RouteCall) => Promise<ChatResult>;
}

export async function runListen(deps: ListenDeps): Promise<never> {
  const { tg, dir, root, bin, off = switchedOff } = deps;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const say = (html: string) => tg.sendMessage(html).catch((e: Error) => console.error(e.message));
  // The watchdog's view of the register: every project with a home; collisions only where work goes on.
  const watched = deps.projects;
  const openPulls = (repo: string): OpenPull[] | undefined => {
    const r = spawnSync(
      "gh",
      ["pr", "list", "-R", repo, "--state", "open", "--limit", "50", "--json", "number,baseRefName,files"],
      { encoding: "utf8", timeout: 60_000 },
    );
    try {
      return r.status === 0 ? (JSON.parse(r.stdout) as OpenPull[]) : undefined;
    } catch {
      return undefined;
    }
  };
  // Collisions count only between pull requests into the default branch; it rarely changes, so it is read once.
  const defaults = new Map<string, string>();
  const defaultBranch = (repo: string): string | undefined => {
    if (!defaults.has(repo)) {
      const r = spawnSync(
        "gh",
        ["repo", "view", repo, "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"],
        {
          encoding: "utf8",
          timeout: 30_000,
        },
      );
      if (r.status === 0 && r.stdout.trim()) defaults.set(repo, r.stdout.trim());
    }
    return defaults.get(repo);
  };
  const watchState = loadWatchState(dir);
  let lastWatch = 0;
  const said = loadSaid(dir);
  let usageFailed = false;
  let lastUsage = 0;
  let offset = 0;
  // Transcripts waiting for the owner's tap, by voice message id; kept in memory, so a restart expires them.
  const transcripts = new Map<number, string>();
  console.log("HUB listening");
  // A newer bundle (an update or rebuild) takes over from this hub, so merged fixes reach it without a manual restart.
  const builtAt = existsSync(bin) ? statSync(bin).mtimeMs : undefined;
  // The owner switched Telegram off, or another hub took over, for example while this computer slept. That one gets every message this one did not confirm.
  const stopIfDone = () => {
    const why = off()
      ? "Telegram is switched off"
      : replaced(dir, new Date())
        ? "another one took over"
        : undefined;
    if (!why) return;
    console.log(`HUB stopping: ${why}`);
    process.exit(0);
  };
  for (;;) {
    // Before the look for a newer bundle: handing over would remove the other hub's heartbeat.
    stopIfDone();
    const newer = newerBin(currentSession(dir), FACTORY_VERSION);
    const next = newer && existsSync(newer) ? newer : undefined;
    if (next || (builtAt !== undefined && existsSync(bin) && statSync(bin).mtimeMs !== builtAt)) {
      console.log("HUB restarting on the updated factory");
      await handOver(dir, tg, offset, () =>
        spawn(process.execPath, [...process.execArgv, next ?? process.argv[1]!, ...process.argv.slice(2)], {
          detached: true,
          stdio: "inherit",
        }).unref(),
      );
      process.exit(0);
    }
    const now = new Date();
    writeHeartbeat(dir, now);
    let batch;
    try {
      batch = await tg.getUpdates(offset, 25);
    } catch (e) {
      console.error((e as Error).message);
      await sleep(5000);
      continue;
    }
    stopIfDone(); // the poll may have outlasted a sleep
    offset = batch.nextOffset;
    for (const u of batch.updates) {
      const c = classifyIncoming(u);
      const again = isSpooled(dir, u);
      // A voice message counts again: the hub may have died while it was transcribed.
      if (again && c.kind !== "voice") continue;
      if (!again) spoolUpdate(dir, u);
      if (c.kind === "prompt") {
        const item = addToInbox(dir, c.text, new Date());
        console.log(`PROMPT ${item.id} ${JSON.stringify(item.text)}`);
        const to = currentSession(dir)?.project;
        await say(
          to
            ? `📥 Passed to Claude in <b>${escapeHtml(to)}</b> (prompt ${item.id}).`
            : `📥 Saved (prompt ${item.id}). No Claude session is listening; the next one you open gets it.`,
        );
      } else if (c.kind === "voice" && !voiceOn()) {
        await say(
          "🎙 Voice is off, please type. (<code>FACTORY_VOICE=1</code> in ~/.config/ai-factory/.env turns it on.)",
        );
      } else if (c.kind === "voice") {
        try {
          const text = await transcribeVoice(tg, deps.chat, c.fileId);
          if (!text) throw new Error("empty transcript");
          transcripts.set(c.messageId, text);
          const m = transcriptMessage(c.messageId, text);
          await tg.sendMessage(m.html, m.markup);
        } catch (e) {
          await say(
            `Could not transcribe the voice message: ${escapeHtml((e as Error).message.slice(0, 300))}`,
          );
        }
      } else if (c.kind === "voice-answer") {
        const text = transcripts.get(c.voiceId);
        transcripts.delete(c.voiceId);
        if (c.messageId) await tg.clearButtons(c.messageId).catch(() => undefined);
        if (text && c.send) {
          const item = addToInbox(dir, text, new Date());
          console.log(`PROMPT ${item.id} ${JSON.stringify(item.text)}`);
          await tg
            .answerCallback(c.callbackId, `Passed to Claude (prompt ${item.id})`)
            .catch(() => undefined);
        } else {
          const why = text ? "Discarded" : "This transcript has expired: send the voice message again";
          await tg.answerCallback(c.callbackId, why).catch(() => undefined);
        }
      } else if (c.kind === "command" && c.name === "help") {
        await say(HELP_TEXT);
      } else if (c.kind === "command" && c.name === "usage") {
        const t = claudePlanUsage();
        await say(
          t
            ? `<pre>${escapeHtml(usageSummary(t))}</pre>`
            : "Could not read the usage: is Claude Code logged in?",
        );
      } else if (c.kind === "command" && c.name === "jobs") {
        const now = new Date();
        await say(
          jobsText(
            watched().flatMap((p) => readJobs(p.home, p.name, p.repo)),
            now,
          ),
        );
      } else if (c.kind === "command" && c.name === "status") {
        const r = spawnSync(process.execPath, [bin, "status"], {
          cwd: root,
          encoding: "utf8",
          timeout: 120_000,
        });
        await say(`<pre>${escapeHtml((r.stdout || r.stderr || "no projects").slice(0, 3500))}</pre>`);
      }
    }
    for (const i of unacked(dir, new Date(), 5 * 60_000)) {
      if (said.has(`prompt:${i.id}`)) continue;
      said.add(`prompt:${i.id}`);
      saveSaid(dir, said);
      await say(
        `⏳ Claude has not picked up your message (prompt ${i.id}) for 5 minutes: the session may have stopped or be busy. /usage shows whether the limit is the reason.`,
      );
    }
    if (Date.now() - lastWatch > WATCH_EVERY_MS) {
      lastWatch = Date.now();
      try {
        const found = watch(watched(), watchState, { now: new Date(), openPulls, defaultBranch });
        for (const f of freshFindings(found, watchState)) {
          if (f.wake) console.log(wakeLine(f));
          if (f.telegram) await say(findingHtml(f));
        }
        saveWatchState(dir, watchState);
      } catch (e) {
        console.error(`watchdog: ${(e as Error).message}`);
      }
    }
    if (Date.now() - lastUsage > 20 * 60_000) {
      lastUsage = Date.now();
      const t = claudePlanUsage();
      if (!t && !usageFailed)
        await say("⚠️ Could not read the Claude usage: Claude Code may not be running or logged in.");
      usageFailed = !t;
      const alerts = t ? usageAlerts(parseUsage(t), said) : [];
      saveSaid(dir, said);
      for (const a of alerts) await say(escapeHtml(a));
    }
  }
}
