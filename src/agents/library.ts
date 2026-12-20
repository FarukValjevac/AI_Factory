import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse, stringify } from "yaml";
import { z } from "zod";

/**
 * The agent library: every agent the factory ever made is kept, and only the ones a project names in its
 * activation are loaded by its jobs. Two folders: reviewed agents in the factory repo, and agents jobs
 * created in the owner's home. Nothing is ever deleted from either.
 */

export const NAME = /^[a-z][a-z0-9-]{1,40}$/;

const Frontmatter = z.object({
  name: z.string().regex(NAME, "lowercase letters, digits and dashes"),
  description: z.string().min(20),
  model: z.enum(["opus", "sonnet", "haiku", "fable"]).optional(),
  effort: z.string().optional(),
  tools: z.string().optional(),
  /** Library notes: when and why it was made, what its trial showed. Not passed to the model. */
  added: z.string().optional(),
  origin: z.string().optional(),
  trial: z.string().optional(),
});

export interface LibraryAgent {
  name: string;
  description: string;
  model?: string;
  tools?: string[];
  added?: string;
  origin?: string;
  trial?: string;
  prompt: string;
  /** "repo" (reviewed, in factory/agent-library) or "home" (made by a job). */
  source: "repo" | "home";
  file: string;
}

/** The library folders: the repo's reviewed agents, then the home's job-made ones (FACTORY_AGENT_LIBRARY overrides). */
export function libraryDirs(factoryRoot: string, env: NodeJS.ProcessEnv = process.env) {
  return {
    repo: join(factoryRoot, "factory", "agent-library"),
    home: env.FACTORY_AGENT_LIBRARY
      ? resolve(env.FACTORY_AGENT_LIBRARY)
      : join(homedir(), ".local", "share", "ai-factory", "agent-library"),
  };
}

export function parseAgent(text: string, source: "repo" | "home", file: string): LibraryAgent {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error(`${file}: no frontmatter`);
  const fm = Frontmatter.parse(parse(m[1] ?? ""));
  const prompt = (m[2] ?? "").trim();
  if (prompt.length < 20) throw new Error(`${file}: the instructions are missing`);
  return {
    name: fm.name,
    description: fm.description,
    model: fm.model,
    tools: fm.tools
      ?.split(",")
      .map((t) => t.trim())
      .filter(Boolean),
    added: fm.added,
    origin: fm.origin,
    trial: fm.trial,
    prompt,
    source,
    file,
  };
}

/** Every agent in the library; a repo agent wins over a home one of the same name. */
export function listLibrary(dirs: { repo: string; home: string }): LibraryAgent[] {
  const byName = new Map<string, LibraryAgent>();
  for (const [source, dir] of [
    ["home", dirs.home],
    ["repo", dirs.repo],
  ] as const) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)
      .filter((f) => f.endsWith(".md") && f !== "README.md")
      .sort()) {
      const file = join(dir, f);
      byName.set(f.slice(0, -3), parseAgent(readFileSync(file, "utf8"), source, file));
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function findAgent(dirs: { repo: string; home: string }, name: string): LibraryAgent | undefined {
  return listLibrary(dirs).find((a) => a.name === name);
}

/** Agents whose name or description contain all the words, best match (most word hits in the name) first. */
export function searchLibrary(dirs: { repo: string; home: string }, words: string[]): LibraryAgent[] {
  const ws = words.map((w) => w.toLowerCase()).filter(Boolean);
  return listLibrary(dirs)
    .filter((a) => ws.every((w) => `${a.name} ${a.description}`.toLowerCase().includes(w)))
    .sort(
      (a, b) => ws.filter((w) => b.name.includes(w)).length - ws.filter((w) => a.name.includes(w)).length,
    );
}

/** Saves a new agent to the home library. Never overwrites: an existing name in either folder is refused. */
export function addAgent(
  dirs: { repo: string; home: string },
  agent: {
    name: string;
    description: string;
    prompt: string;
    tools?: string;
    model?: string;
    origin?: string;
  },
  today: string,
): string {
  if (!NAME.test(agent.name)) throw new Error(`"${agent.name}": use lowercase letters, digits and dashes`);
  if (findAgent(dirs, agent.name))
    throw new Error(`"${agent.name}" is already in the library; pick another name`);
  const fm = Frontmatter.parse({
    name: agent.name,
    description: agent.description,
    ...(agent.model ? { model: agent.model } : {}),
    ...(agent.tools ? { tools: agent.tools } : {}),
    added: today,
    ...(agent.origin ? { origin: agent.origin } : {}),
  });
  mkdirSync(dirs.home, { recursive: true });
  const file = join(dirs.home, `${agent.name}.md`);
  const text = `---\n${stringify(fm).trim()}\n---\n\n${agent.prompt.trim()}\n`;
  parseAgent(text, "home", file);
  writeFileSync(file, text, { flag: "wx" });
  return file;
}

/** The --agents object Claude Code takes: name → description, prompt, tools, model. */
export function agentsArg(agents: LibraryAgent[], models: Record<string, string | undefined> = {}) {
  return Object.fromEntries(
    agents.map((a) => {
      const model = models[a.name] ?? a.model;
      return [
        a.name,
        {
          description: a.description,
          prompt: a.prompt,
          ...(a.tools?.length ? { tools: a.tools } : {}),
          ...(model ? { model } : {}),
        },
      ];
    }),
  );
}

/**
 * The library agents a project's activation names: roles that are not core (core: the plugin's agents and
 * Claude Code's built-in ones). `unknown` lists roles found nowhere, which the job refuses to start with.
 */
export function projectAgents(
  roles: Record<string, string>,
  levels: Record<string, { model: string }>,
  core: string[],
  dirs: { repo: string; home: string },
): { agents: LibraryAgent[]; models: Record<string, string | undefined>; unknown: string[] } {
  const builtIn = new Set(["Explore", "Plan", "general-purpose"]);
  const wanted = Object.keys(roles).filter((r) => !core.includes(r) && !builtIn.has(r));
  const agents: LibraryAgent[] = [];
  const unknown: string[] = [];
  for (const name of wanted) {
    const a = findAgent(dirs, name);
    if (a) agents.push(a);
    else unknown.push(name);
  }
  const models = Object.fromEntries(agents.map((a) => [a.name, levels[roles[a.name] ?? ""]?.model]));
  return { agents, models, unknown };
}

/** Core agent names: the ones the factory plugin ships (.claude-plugin/plugin.json). */
export function coreAgents(factoryRoot: string): string[] {
  const manifest = JSON.parse(readFileSync(join(factoryRoot, ".claude-plugin", "plugin.json"), "utf8")) as {
    agents?: string[];
  };
  return (manifest.agents ?? []).map((p) => p.split("/").pop()?.replace(/\.md$/, "") ?? p);
}

/** One line per job in the home library's usage.jsonl: which library agents it loaded (read by the Coach). */
export function logAgentUse(
  dirs: { home: string },
  entry: { day: string; project: string; issue: number; agents: string[] },
): void {
  if (!entry.agents.length) return;
  mkdirSync(dirs.home, { recursive: true });
  writeFileSync(join(dirs.home, "usage.jsonl"), JSON.stringify(entry) + "\n", { flag: "a" });
}
