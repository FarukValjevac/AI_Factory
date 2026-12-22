// Voice messages to prompts: the hub downloads the owner's voice message, has the model routed for `speech`
// transcribe it and shows the transcript with two buttons; only "Send as prompt" passes it on like a text prompt.
// Telegram sends OGG/Opus (.oga); it goes to the model as is (input_audio format ogg), without converting.
import type { ChatResult } from "../models/gateway.js";
import { attachFile } from "../models/media.js";
import type { RouteCall } from "../models/router.js";
import { escapeHtml } from "../decisions/card.js";
import type { Telegram } from "./client.js";

export const TRANSCRIBE_PROMPT =
  "Transcribe this voice message word for word, in its own language. Answer with the transcript only.";

/** The transcript of a voice message the owner sent. */
export async function transcribeVoice(
  tg: Pick<Telegram, "downloadFile">,
  chat: (call: RouteCall) => Promise<ChatResult>,
  fileId: string,
): Promise<string> {
  const { path, bytes } = await tg.downloadFile(fileId);
  const r = await chat({
    capability: "speech",
    task: "voice-prompt",
    messages: [{ role: "user", content: TRANSCRIBE_PROMPT }],
    attachments: [attachFile(path, bytes)],
  });
  return r.text.trim();
}

/** The message that shows a transcript for confirmation, with its buttons. */
export function transcriptMessage(voiceId: number, transcript: string) {
  return {
    html: `🎙 <b>Transcript</b>\n${escapeHtml(transcript)}\n\nSend it to Claude as a prompt?`,
    markup: {
      inline_keyboard: [
        [
          { text: "✅ Send as prompt", callback_data: `voice:${voiceId}:send` },
          { text: "🗑 Discard", callback_data: `voice:${voiceId}:discard` },
        ],
      ],
    },
  };
}
