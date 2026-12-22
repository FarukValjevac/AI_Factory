import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
