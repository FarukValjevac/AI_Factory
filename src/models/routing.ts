// The routing policy (factory/routing.yml): an ordered model list per capability, and per named task. A list
// names models by id, by alias, or by tier (a named group of models, e.g. cheap or strong), so a list can end in
// "any strong model". A project overrides it with routing.yml in its factory home (never in the project's
// repository). Checked against the registry and resolved to concrete model ids when loaded.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { CAPABILITIES, type Capability, loadRegistry, type Model } from "./registry.js";

const Chain = z.array(z.string()).min(1);
const Usd = z.number().min(0);
const Name = z.string().regex(/^[a-z][\w-]*$/, "a name is lower-case letters, digits, - and _");

const RoutingSchema = z
  .object({
    /** Short names for model ids, e.g. `sonnet: anthropic/claude-sonnet-5.6`. */
    aliases: z.record(Name, z.string()).default({}),
    /** Named groups of models (ids or aliases), best first, e.g. `cheap: [haiku, mistral-flash]`. */
    tiers: z.record(Name, Chain).default({}),
    /** The models to try per capability, best first: ids, aliases or tiers. */
    capabilities: z.partialRecord(z.enum(CAPABILITIES), Chain).default({}),
    /** A named task (e.g. `commit-message`) with its own list; it beats the capability's list. */
    tasks: z.record(z.string(), Chain).default({}),
    /** Only free models; FACTORY_FREE_ONLY=1 or 0 overrides it. */
    free_only: z.boolean().optional(),
    /** Daily caps in USD (UTC day, from the model usage log). Only paid models are ever capped. */
    budgets: z
      .object({
        /** Per paid model, unless `models` names its own cap. */
        model_daily_usd: Usd.optional(),
        models: z.record(z.string(), Usd).optional(),
        /** Per product (a call's `product`), over all paid models. */
        product_daily_usd: Usd.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type Routing = z.infer<typeof RoutingSchema>;

function parseFile(text: string, file: string): Routing {
  const parsed = RoutingSchema.safeParse(parse(text) ?? {});
  if (!parsed.success)
    throw new Error(
      `${file}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  return parsed.data;
}

/**
 * Checks a policy against the registry and resolves every list to concrete model ids, without duplicates.
 * A tier inside a capability's list keeps only its models with that capability; an id or alias without it is an
 * error. Throws with every problem.
 */
export function resolveRouting(r: Routing, models: Model[], file = "routing.yml"): Routing {
  const byId = new Map(models.map((m) => [m.id, m]));
  const problems: string[] = [];
  const clash = Object.keys(r.aliases).filter((a) => a in r.tiers);
  if (clash.length) problems.push(`${clash.join(", ")}: both an alias and a tier`);
  for (const [a, id] of Object.entries(r.aliases))
    if (!byId.has(id)) problems.push(`aliases.${a}: unknown model ${id}`);
  /** An id or alias to its model id; undefined (with a problem) when unknown. */
  const model = (where: string, name: string) => {
    const id = r.aliases[name] ?? name;
    if (byId.has(id)) return id;
    problems.push(`${where}: unknown model ${name}`);
    return undefined;
  };
  for (const [t, members] of Object.entries(r.tiers)) members.forEach((m) => model(`tiers.${t}`, m));
  const resolve = (where: string, chain: string[], cap?: Capability) => {
    const ids = chain.flatMap((entry) => {
      const tier = r.tiers[entry];
      if (tier) {
        const ids = tier
          .map((m) => r.aliases[m] ?? m)
          .filter((id) => !cap || byId.get(id)?.capabilities.includes(cap));
        if (!ids.length) problems.push(`${where}: tier ${entry} has no model with ${cap}`);
        return ids;
      }
      const id = model(where, entry);
      if (id && cap && !byId.get(id)!.capabilities.includes(cap)) {
        problems.push(`${where}: ${entry} does not have ${cap}`);
        return [];
      }
      return id ? [id] : [];
    });
    return [...new Set(ids)];
  };
  const capabilities = Object.fromEntries(
    Object.entries(r.capabilities).map(([cap, chain]) => [
      cap,
      resolve(`capabilities.${cap}`, chain, cap as Capability),
    ]),
  );
  const tasks = Object.fromEntries(
    Object.entries(r.tasks).map(([t, chain]) => [t, resolve(`tasks.${t}`, chain)]),
  );
  for (const id of Object.keys(r.budgets?.models ?? {}))
    if (!byId.has(id)) problems.push(`budgets.models: unknown model ${id}`);
  if (problems.length) throw new Error(`${file}: ${[...new Set(problems)].join("; ")}`);
  return { ...r, capabilities, tasks };
}

/** Parses one routing file and resolves it against the registry; throws with every problem. */
export function parseRouting(text: string, models: Model[], file = "routing.yml"): Routing {
  return resolveRouting(parseFile(text, file), models, file);
}

/** The project's override file: routing.yml in its factory home. */
export const routingOverride = (home: string) => join(home, "routing.yml");

/**
 * The factory policy with the project's overrides (from `home`, when given) laid over it, entry by entry, then
 * resolved: an override may use the factory's aliases and tiers.
 */
export function loadRouting(root: string, home?: string): Routing {
  const models = loadRegistry(root);
  const file = join(root, "factory", "routing.yml");
  const base = parseFile(readFileSync(file, "utf8"), file);
  const over = home && routingOverride(home);
  if (!over || !existsSync(over)) return resolveRouting(base, models, file);
  const o = parseFile(readFileSync(over, "utf8"), over);
  const merged: Routing = {
    aliases: { ...base.aliases, ...o.aliases },
    tiers: { ...base.tiers, ...o.tiers },
    capabilities: { ...base.capabilities, ...o.capabilities },
    tasks: { ...base.tasks, ...o.tasks },
    free_only: o.free_only ?? base.free_only,
    budgets: {
      ...base.budgets,
      ...o.budgets,
      models: { ...base.budgets?.models, ...o.budgets?.models },
    },
  };
  return resolveRouting(merged, models, `${file} with ${over}`);
}

/** The ordered models for a call: the task's list when there is one, else the capability's. */
export function modelsFor(r: Routing, capability: Capability, task?: string): string[] {
  const chain = (task && r.tasks[task]) || r.capabilities[capability];
  if (!chain && capability === "image_generation")
    throw new Error(
      "Image generation is off: it needs a paid model, and the factory only uses your coding agent's own models",
    );
  if (!chain)
    throw new Error(`No models routed for ${task ? `task ${task} or ` : ""}capability ${capability}`);
  return chain;
}

/** Is routing limited to free models? FACTORY_FREE_ONLY (1/true or 0/false) beats routing.yml's free_only. */
export function freeOnly(r: Routing, env: NodeJS.ProcessEnv = process.env): { on: boolean; from: string } {
  const v = env.FACTORY_FREE_ONLY?.trim().toLowerCase();
  if (v === "1" || v === "true") return { on: true, from: "FACTORY_FREE_ONLY" };
  if (v === "0" || v === "false") return { on: false, from: "FACTORY_FREE_ONLY" };
  return { on: r.free_only ?? false, from: "routing.yml" };
}

/** A paid model's daily cap in USD; undefined when uncapped. */
export const modelCap = (r: Routing, id: string) => r.budgets?.models?.[id] ?? r.budgets?.model_daily_usd;
