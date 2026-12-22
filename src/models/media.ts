// Files as model inputs: an image becomes an image_url part with a data URL, an audio clip an input_audio part.
// Generated images come back as files with their prompt, by default outside any project (mediaDir).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join } from "node:path";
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

/** Where generated images go without --out: FACTORY_MEDIA_DIR, else ~/.local/state/ai-factory/media. */
export function mediaDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.FACTORY_MEDIA_DIR || join(homedir(), ".local", "state", "ai-factory", "media");
}

/**
 * Writes each image (a data URL) to `out`, the second one to `<stem>-2<ext>` and so on, and the prompt to
 * `<stem>.prompt.txt`. The extension follows the image's type (a model may answer JPEG to a .png name).
 * Returns the image files.
 */
export function saveImages(images: string[], out: string, prompt: string): string[] {
  const ext = extname(out);
  const stem = out.slice(0, out.length - ext.length);
  mkdirSync(dirname(out), { recursive: true });
  const files = images.map((url, i) => {
    // shortcut: only data URLs (what OpenRouter returns today); fetch http URLs if a model ever sends them.
    const m = /^data:image\/([\w.+-]+);base64,(.*)$/s.exec(url);
    if (!m) throw new Error(`generated image is not a data URL: ${url.slice(0, 40)}`);
    const type = m[1] === "jpeg" ? ".jpg" : `.${m[1]}`;
    const fileExt = ext.toLowerCase() === type || (type === ".jpg" && /^\.jpe?g$/i.test(ext)) ? ext : type;
    const file = `${stem}${i === 0 ? "" : `-${i + 1}`}${fileExt}`;
    writeFileSync(file, Buffer.from(m[2]!, "base64"));
    return file;
  });
  writeFileSync(`${stem}.prompt.txt`, prompt);
  return files;
}
