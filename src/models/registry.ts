// The model registry (factory/models.yml): every model the factory may use, with its capabilities, price, context
// size and privacy class. Each entry cites its source; numbers are never invented.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { TIERS } from "../runtimes/runtime.js";

export const CAPABILITIES = [
  "planning",
  "coding",
  "review",
  "tests",
  "docs",
  "summaries",
  "translation",
  "image_understanding",
  "image_generation",
  "speech",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/**
 * no_training: the provider does not train on API inputs. may_train: inputs may be logged or used for training
 * (most free endpoints); such a model never receives code, secrets or project data.
 */
export const PRIVACY_CLASSES = ["no_training", "may_train"] as const;

const Usd = z.number().min(0);
const Capability = z.enum(CAPABILITIES);

const ModelSchema = z
  .object({
    /** The provider's model id, e.g. `anthropic/claude-sonnet-4.5`. */
    id: z.string().regex(/^[\w.~-]+\/[\w.:~/-]+$/, "id must be <vendor>/<model>"),
    /**
     * `local`: a model on the person's own OpenAI-compatible server (FACTORY_LOCAL_BASE_URL), id `local/<name>`.
     * `host`: the project's coding agent, id `host/<level>` (host.ts).
     */
    provider: z.enum(["openrouter", "local", "host"]),
    capabilities: z.array(Capability).min(1),
    paid: z.boolean(),
    /** USD per million tokens; `request` is USD per call for models priced per request. */
    price: z
      .object({ input: Usd, output: Usd, image_output: Usd.optional(), request: Usd.optional() })
      .strict(),
    /** Context size in tokens. */
    context: z.number().int().positive(),
    privacy: z.enum(PRIVACY_CLASSES),
    /** Where the price, context and capabilities come from. */
    source: z.url(),
    /** The data-use terms that set the privacy class. */
    data_terms: z.url(),
    /** The latest eval score per capability (passed share, 0..1), with the date and the run that measured it. */
    evals: z
      .partialRecord(
        Capability,
        z
          .object({
            score: z.number().min(0).max(1),
            date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            /** The run under evals/results/capabilities/ with its scorecard. */
            run: z.string().min(1),
          })
          .strict(),
      )
      .default({}),
    notes: z.string().optional(),
  })
  .strict()
  .refine((m) => m.paid === Object.values(m.price).some((p) => p > 0), {
    message: "paid must be true exactly when a price is above 0",
  });
export type Model = z.infer<typeof ModelSchema>;

export const RegistrySchema = z
  .object({ models: z.array(ModelSchema) })
  .strict()
  .superRefine((r, ctx) => {
    const ids = r.models.map((m) => m.id);
    const dup = ids.find((id, i) => ids.indexOf(id) !== i);
    if (dup) ctx.addIssue({ code: "custom", message: `model ${dup} is listed twice` });
  });

export function parseRegistry(text: string, file = "models.yml"): Model[] {
  const parsed = RegistrySchema.safeParse(parse(text) ?? {});
  if (!parsed.success)
    throw new Error(
      `${file}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  return parsed.data.models;
}

export function loadRegistry(root: string, env: NodeJS.ProcessEnv = process.env): Model[] {
  const file = join(root, "factory", "models.yml");
  return [...HOST_MODELS, ...parseRegistry(readFileSync(file, "utf8"), file), ...localModels(env)];
}

/**
 * The project's coding agent at each level. Not `paid`: it runs on the owner's subscription. The agent works in the
 * project anyway, so it may see project data. Audio is missing: Claude Code takes none.
 */
const HOST_MODELS: Model[] = TIERS.map((tier) =>
  ModelSchema.parse({
    id: `host/${tier}`,
    provider: "host",
    capabilities: CAPABILITIES.filter((c) => c !== "speech" && c !== "image_generation"),
    paid: false,
    price: { input: 0, output: 0 },
    context: 1_000_000,
    privacy: "no_training",
    source: "https://code.claude.com/docs/en/model-config",
    data_terms: "https://code.claude.com/docs/en/data-usage",
  }),
);

/**
 * The models on a local OpenAI-compatible server (Ollama, vLLM, LM Studio): FACTORY_LOCAL_BASE_URL, and the
 * comma-separated names in FACTORY_LOCAL_MODELS. Free, and nothing leaves the machine. Capabilities are what each
 * may be routed to, not proven strengths: the capability evals measure them.
 */
export function localModels(env: NodeJS.ProcessEnv): Model[] {
  const base = env.FACTORY_LOCAL_BASE_URL;
  if (!base) return [];
  // shortcut: one context size for every local model; add a per-model setting when someone needs it.
  const context = Number(env.FACTORY_LOCAL_CONTEXT || 32768);
  return (env.FACTORY_LOCAL_MODELS ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean)
    .map((name) =>
      ModelSchema.parse({
        id: `local/${name}`,
        provider: "local",
        capabilities: ["planning", "coding", "review", "tests", "docs", "summaries", "translation"],
        paid: false,
        price: { input: 0, output: 0 },
        context,
        privacy: "no_training",
        source: base,
        data_terms: base,
      }),
    );
}

/** The models that can do `cap`; all of them without one. */
export const withCapability = (models: Model[], cap?: Capability) =>
  cap ? models.filter((m) => m.capabilities.includes(cap)) : models;

/** One line per model, for `factory models`. */
export function modelLine(m: Model): string {
  const price = !m.paid
    ? m.provider === "host"
      ? "on your agent's plan"
      : "free"
    : m.price.request !== undefined
      ? `$${m.price.request} per request`
      : `$${m.price.input}/$${m.price.output} per M in/out`;
  const evals = Object.entries(m.evals).map(([cap, e]) => `${cap} ${e.score.toFixed(2)} (${e.date})`);
  return [
    `${m.id} · ${price} · ${Math.round(m.context / 1000)}k · ${m.privacy} · ${m.capabilities.join(", ")}`,
    ...(evals.length ? [`evals: ${evals.join(", ")}`] : []),
  ].join(" · ");
}
