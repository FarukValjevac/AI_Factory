// Files as model inputs: an image becomes an image_url part with a data URL, an audio clip an input_audio part.
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import type { Attachment } from "./gateway.js";

const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

/** Formats OpenRouter names for input_audio; which ones a model accepts depends on the model. */
const AUDIO_FORMATS = ["wav", "mp3", "aiff", "aac", "ogg", "flac", "m4a"];

/** The file as an attachment, by its extension (.oga, Telegram's voice files, counts as ogg). */
export function attachFile(file: string, bytes: Buffer = readFileSync(file)): Attachment {
  const ext = extname(file).toLowerCase();
  const image = IMAGE_TYPES[ext];
  if (image)
    return { type: "image_url", image_url: { url: `data:${image};base64,${bytes.toString("base64")}` } };
  const format = ext === ".oga" ? "ogg" : ext.slice(1);
  if (AUDIO_FORMATS.includes(format))
    return { type: "input_audio", input_audio: { data: bytes.toString("base64"), format } };
  throw new Error(
    `${file}: unsupported file type (images: ${Object.keys(IMAGE_TYPES).join(" ")}; audio: .${AUDIO_FORMATS.join(" .")} .oga)`,
  );
}
