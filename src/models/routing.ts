// The routing policy (factory/routing.yml): an ordered model list per capability, and per named task. A project
// overrides it with routing.yml in its factory home (never in the project's repository). Checked against the
// registry: every model must exist and, in a capability's list, have that capability.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { CAPABILITIES, type Capability, loadRegistry, type Model } from "./registry.js";

const Chain = z.array(z.string()).min(1);

const RoutingSchema = z
  .object({
    /** The models to try per capability, best first. */
    capabilities: z.partialRecord(z.enum(CAPABILITIES), Chain).default({}),
    /** A named task (e.g. `commit-message`) with its own list; it beats the capability's list. */
    tasks: z.record(z.string(), Chain).default({}),
  })
  .strict();
export type Routing = z.infer<typeof RoutingSchema>;

/** Parses one routing file and checks it against the registry; throws with every problem. */
export function parseRouting(text: string, models: Model[], file = "routing.yml"): Routing {
  const parsed = RoutingSchema.safeParse(parse(text) ?? {});
  const problems = parsed.success
    ? checkRouting(parsed.data, models)
    : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  if (problems.length) throw new Error(`${file}: ${problems.join("; ")}`);
  return parsed.data!;
}

function checkRouting(r: Routing, models: Model[]): string[] {
  const byId = new Map(models.map((m) => [m.id, m]));
  const problems: string[] = [];
  for (const [cap, chain] of Object.entries(r.capabilities))
    for (const id of chain) {
      const m = byId.get(id);
      if (!m) problems.push(`capabilities.${cap}: unknown model ${id}`);
      else if (!m.capabilities.includes(cap as Capability))
        problems.push(`capabilities.${cap}: ${id} does not have ${cap}`);
    }
  for (const [task, chain] of Object.entries(r.tasks))
    for (const id of chain) if (!byId.has(id)) problems.push(`tasks.${task}: unknown model ${id}`);
  return problems;
}

/** The project's override file: routing.yml in its factory home. */
export const routingOverride = (home: string) => join(home, "routing.yml");

/** The factory policy with the project's overrides (from `home`, when given) laid over it, entry by entry. */
export function loadRouting(root: string, home?: string): Routing {
  const models = loadRegistry(root);
  const file = join(root, "factory", "routing.yml");
  const base = parseRouting(readFileSync(file, "utf8"), models, file);
  const over = home && routingOverride(home);
  if (!over || !existsSync(over)) return base;
  const o = parseRouting(readFileSync(over, "utf8"), models, over);
  return {
    capabilities: { ...base.capabilities, ...o.capabilities },
    tasks: { ...base.tasks, ...o.tasks },
  };
}

/** The ordered models for a call: the task's list when there is one, else the capability's. */
export function modelsFor(r: Routing, capability: Capability, task?: string): string[] {
  const chain = (task && r.tasks[task]) || r.capabilities[capability];
  if (!chain)
    throw new Error(`No models routed for ${task ? `task ${task} or ` : ""}capability ${capability}`);
  return chain;
}
