import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The factory's version, read from its package.json at run time: release pull requests bump package.json only, so
 * a version built into the bundle (factory/bin/factory.mjs) would go stale. Works from src/ and from the bundle.
 */
function readVersion(): string {
  for (let dir = dirname(fileURLToPath(import.meta.url)); ; dir = dirname(dir)) {
    const pkg = join(dir, "package.json");
    if (existsSync(pkg)) return (JSON.parse(readFileSync(pkg, "utf8")) as { version: string }).version;
    if (dirname(dir) === dir) throw new Error("package.json of the factory not found");
  }
}

export const FACTORY_VERSION: string = readVersion();

/**
 * A newer installed plugin version than the one in `pluginDir` (…/factory/<version>/), if any. Claude Code keeps every
 * version side by side and a session stays on the one it started with.
 */
export function newerInstalled(pluginDir: string): string | undefined {
  const isVersion = (v: string) => /^\d+\.\d+\.\d+$/.test(v);
  const own = basename(pluginDir);
  if (!isVersion(own)) return undefined;
  const byVersion = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  const newest = readdirSync(dirname(pluginDir)).filter(isVersion).sort(byVersion).at(-1)!;
  return byVersion(newest, own) > 0 ? newest : undefined;
}
