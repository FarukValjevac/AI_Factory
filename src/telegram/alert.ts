// Alerts from a cloud session. Nobody can wait for a tap there: an idle machine pauses, and only one program may poll
// a bot that several projects share. So the owner gets the question with a link, and answers in the session.
import { spawnSync } from "node:child_process";
import { escapeHtml, linkRefs, type Card } from "../decisions/card.js";
import { isCloudSession, telegramConfigFromEnv, type TelegramConfig } from "./client.js";

/** Where the owner answers: the page of this cloud session. */
export function sessionLink(env = process.env): string | undefined {
  const id = /^(?:cse|session)_(\w+)$/.exec(env.CLAUDE_CODE_REMOTE_SESSION_ID ?? "")?.[1];
  return id && `https://claude.ai/code/session_${id}`;
}

type Question = Pick<Card, "title" | "context" | "options" | "recommended">;

/** Telegram refuses a message over 4096 characters: past this, only the titles are listed. */
const LONG = 3500;

export function alertText(project: string, cards: Question[], link?: string, repo?: string): string {
  const t = (s: string) => linkRefs(s, repo);
  const head = `🟡 <b>${escapeHtml(project)}</b> needs your decision`;
  const where = link ? `<a href="${link}">Answer in Claude</a>` : "Answer in Claude, in this project.";
  const foot = `${where}\n<i>Replies here in Telegram are not read.</i>`;
  const full = cards.map((c) =>
    [
      `<b>${t(c.title)}</b>`,
      t(c.context),
      ...c.options.map((o, i) => `• ${t(o.label)}${i === c.recommended ? " (recommended)" : ""}`),
    ].join("\n"),
  );
  const text = [head, ...full, foot].join("\n\n");
  return text.length <= LONG ? text : [head, ...cards.map((c) => `• ${t(c.title)}`), foot].join("\n");
}

/** Node reads the proxy settings only at its start, so the request runs in a process of its own. */
const SEND = `
const { url, body } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) })
  .then(async (r) => process.exit(r.ok && (await r.json()).ok ? 0 : r.status === 401 || r.status === 404 ? 3 : 4), () => process.exit(5));
`;

/** Says why a message was not sent, without the address: it holds the token. */
const WHY: Record<number, string> = {
  3: "Telegram does not know this bot token",
  4: "Telegram or the network policy refused it: allow api.telegram.org, and write to the bot once",
  5: "api.telegram.org cannot be reached: allow it in the environment's network access",
};

export function sendAlert(cfg: TelegramConfig, text: string): string | undefined {
  const r = spawnSync(process.execPath, ["-e", SEND], {
    input: JSON.stringify({
      url: `${cfg.apiBase ?? "https://api.telegram.org"}/bot${cfg.token}/sendMessage`,
      body: {
        chat_id: cfg.ownerId,
        text,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      },
    }),
    env: { ...process.env, NODE_USE_ENV_PROXY: "1", NODE_NO_WARNINGS: "1" },
    stdio: ["pipe", "ignore", "ignore"],
    timeout: 30_000,
  });
  return r.status === 0 ? undefined : (WHY[r.status ?? 5] ?? "the message could not be sent");
}

/**
 * In a cloud session with a bot: sends the questions. Returns what to add to the command's output, nothing elsewhere.
 * Never throws: the question itself is asked in the session either way.
 */
export function alertOwner(
  project: string,
  cards: Question[],
  repo?: string,
  env = process.env,
  send = sendAlert,
): { alerted?: boolean; alert_error?: string } {
  if (!isCloudSession(env)) return {};
  const cfg = telegramConfigFromEnv(env, "send");
  if (!cfg) return {};
  const error = send(cfg, alertText(project, cards, sessionLink(env), repo));
  return error ? { alerted: false, alert_error: error } : { alerted: true };
}
