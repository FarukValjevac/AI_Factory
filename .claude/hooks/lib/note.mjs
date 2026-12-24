// Notes for the factory's own improvement (src/learning/friction.ts): that a guard refused something or crashed.
// Only its name, the time and the version: never the command, a path or a text.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { factoryHome, projectRoot } from "./home.mjs";

function version() {
  try {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
    return JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
  } catch {
    return undefined; // the copy a job pinned
  }
}

/** Call it once per guard: it writes the note when the guard ends with a refusal (exit 2) or a crash. */
export function noteTrouble(guard, input) {
  process.on("exit", (code) => {
    if (!code) return;
    try {
      const home = factoryHome(projectRoot(input?.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd()));
      if (!existsSync(join(home, "activation.yml"))) return;
      const kind = code === 2 ? "guard_refused" : "guard_crashed";
      const note = { at: new Date().toISOString(), kind, what: guard, version: version() };
      mkdirSync(join(home, "state"), { recursive: true });
      appendFileSync(join(home, "state", "friction.jsonl"), JSON.stringify(note) + "\n");
    } catch {
      // a note is never worth a failure
    }
  });
}
