import { claude } from "./claude.js";
import { codex } from "./codex.js";
import { opencode } from "./opencode.js";
import type { Runtime, RuntimeName } from "./runtime.js";

export const RUNTIMES: Record<RuntimeName, Runtime> = { claude, codex, opencode };
