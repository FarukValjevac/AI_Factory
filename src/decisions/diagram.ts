import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

export type CommandRunner = (cmd: string, args: string[]) => Promise<void>;

const defaultRunner: CommandRunner = async (cmd, args) => {
  await promisify(execFile)(cmd, args, { timeout: 120_000 });
};

const CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

/** A local Chrome for mermaid-cli, so it does not need its own browser download. */
export function findChrome(
  env = process.env,
  exists: (p: string) => boolean = existsSync,
): string | undefined {
  const configured = env.FACTORY_CHROME_PATH ?? env.PUPPETEER_EXECUTABLE_PATH;
  if (configured) return configured;
  return CHROME_PATHS.find(exists);
}

/**
 * Renders Mermaid source to PNG with mermaid-cli (fetched by npx on first use).
 * Returns undefined when rendering fails; callers then send the source as text.
 */
export async function renderMermaid(
  source: string,
  run: CommandRunner = defaultRunner,
): Promise<Uint8Array | undefined> {
  const dir = mkdtempSync(join(tmpdir(), "factory-diagram-"));
  const input = join(dir, "diagram.mmd");
  const output = join(dir, "diagram.png");
  writeFileSync(input, source);
  const args = ["-y", "@mermaid-js/mermaid-cli@11", "-i", input, "-o", output, "-b", "white", "-w", "900"];
  const chrome = findChrome();
  if (chrome) {
    const config = join(dir, "puppeteer.json");
    writeFileSync(config, JSON.stringify({ executablePath: chrome, headless: "shell" }));
    args.push("-p", config);
  }
  try {
    await run("npx", args);
    return new Uint8Array(readFileSync(output));
  } catch {
    return undefined;
  }
}
