#!/usr/bin/env node
// PreToolUse(Read|Grep|Glob|Bash|Edit|Write|MultiEdit|NotebookEdit): the building roles never see the hidden
// acceptance scenarios. Blocks any tool call whose path resolves into the holdout folder (FACTORY_HOLDOUTS, else
// ~/.local/share/ai-factory/holdout; same logic as holdoutBase in src/acceptance/acceptance.ts, a test keeps them in
// step) or whose input names it. Only `factory acceptance`, which runs outside any agent session, reads it.
// Known gap: a script the job writes and runs could still read it; jobs in containers close that (#259).
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { noteTrouble } from "./lib/note.mjs";

const base = process.env.FACTORY_HOLDOUTS
  ? resolve(process.env.FACTORY_HOLDOUTS)
  : join(homedir(), ".local", "share", "ai-factory", "holdout");

const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};
const roots = [...new Set([base, real(base)])];
const inside = (p) => roots.some((r) => p === r || p.startsWith(`${r}/`));
const expand = (p) => (p === "~" || p.startsWith("~/") ? join(homedir(), p.slice(1)) : p);

let input = {};
try {
  input = JSON.parse(readFileSync(0, "utf8") || "{}");
} catch {
  // Unparseable input: nothing to check.
}
noteTrouble("guard-holdout", input);
const tool = input?.tool_input ?? {};
const cwd = typeof input?.cwd === "string" ? input.cwd : process.cwd();

const block = () => {
  process.stderr.write(
    "Blocked: the hidden acceptance scenarios are not for building roles. Build from the issue and the spec; " +
      "the acceptance check runs them after the job.\n",
  );
  process.exit(2);
};

// Any path argument that resolves into the holdout, also through ../ or a symlinked parent.
for (const key of ["file_path", "path", "notebook_path"]) {
  const v = tool[key];
  if (typeof v === "string" && v && inside(real(isAbsolute(expand(v)) ? expand(v) : resolve(cwd, expand(v)))))
    block();
}

// A search (Grep, Glob) from a folder that contains the holdout would read it too, e.g. a Grep over the home folder.
const isSearch = typeof tool.pattern === "string";
const searchFrom = typeof tool.path === "string" && tool.path ? tool.path : isSearch ? cwd : undefined;
if (isSearch && searchFrom) {
  const from = real(isAbsolute(expand(searchFrom)) ? expand(searchFrom) : resolve(cwd, expand(searchFrom)));
  if (roots.some((r) => from === "/" || r === from || r.startsWith(`${from}/`))) block();
}

// Any mention in the input (a Bash command, a Grep pattern or a glob): absolute, home-relative or by folder name.
const text = JSON.stringify(tool);
const home = homedir();
const mentions = roots.flatMap((r) => [r, r.startsWith(home) ? `~${r.slice(home.length)}` : r]);
if (mentions.some((m) => text.includes(m)) || /ai-factory[\\/]+holdout/.test(text)) block();
// $HOME or ${HOME} spelled out in a command.
if (/\$\{?HOME\}?[\\/]+\.local[\\/]+share[\\/]+ai-factory/.test(text) && /holdout/.test(text)) block();

process.exit(0);
