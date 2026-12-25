import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, parseDocument } from "yaml";
import { z } from "zod";
import { RUNTIME_NAMES, TIERS } from "../runtimes/runtime.js";

const Level = z.enum(["L1", "L2", "L3"]);
const BUILT_IN_ROLES = new Set(["Explore", "Plan", "general-purpose"]);

export const ActivationSchema = z
  .object({
    caps: z.object({
      max_active_agents: z.number().int().min(1).max(20),
      max_parallel_implementers: z.number().int().min(1).max(8),
      max_review_rounds: z.number().int().min(1).max(10),
    }),
    budgets: z
      .object({
        /** Dollar cap for one job (one issue), passed to claude as --max-budget-usd. */
        job_max_usd: z.number().positive(),
        /** Dollar cap for all jobs started on one calendar day (UTC); null: none. */
        daily_max_usd: z.number().positive().nullable(),
        /** Re-runs after a crash. Budget stops and owner pauses are never retried. */
        max_retries: z.number().int().min(0).max(3),
        /** No job starts while a limit of the agent's subscription is used at or above this; 100 waits for the limit. */
        plan_max_percent: z.number().min(1).max(100).default(90),
      })
      .refine((b) => b.daily_max_usd === null || b.job_max_usd <= b.daily_max_usd, {
        message: "job_max_usd exceeds daily_max_usd",
      }),
    levels: z.record(
      Level,
      z.object({
        model: z.enum(["opus", "sonnet", "haiku", "fable", ...TIERS]),
        effort: z.enum(["low", "medium", "high", "xhigh", "max"]),
      }),
    ),
    roles: z.record(z.string(), Level),
    /**
     * Roles on trial (docs/role-trials.md). Never part of a job type: only `npm run eval -- trial <role>`
     * adds one to its job types, in the eval copy. Kept or dropped by the owner after the trial.
     */
    trials: z
      .record(
        z.string().regex(/^[a-z][a-z0-9-]*$/),
        z.object({
          level: Level,
          job_types: z.array(z.string()).min(1),
          /** Issue that runs the trial. */
          issue: z.number().int().positive(),
          /** What the role should improve, and on which scorecard metric. */
          hypothesis: z.string().min(10),
        }),
      )
      .default({}),
    /** Headless jobs (run-issue): commands this project adds to the job's allowed list, e.g. `Bash(npm install *)`. */
    jobs: z
      .object({
        extra_allowed_tools: z
          .array(z.string().regex(/^(Bash\(.+\)|[A-Z][A-Za-z]+)$/, "a tool name or Bash(<command pattern>)"))
          .default([]),
        /** The project's check command for the final acceptance on a fresh copy, e.g. `npm run -s test`. */
        final_check: z.string().min(1).optional(),
        final_check_timeout_seconds: z.number().int().positive().default(1800),
        /** Folders linked from the checkout into the fresh copy (installed dependencies). */
        final_link: z.array(z.string().min(1)).default(["node_modules"]),
      })
      .default({ extra_allowed_tools: [], final_check_timeout_seconds: 1800, final_link: ["node_modules"] }),
    /** A local preview of the built app (`factory preview`, docs/previews.md), started only on the owner's approval. */
    preview: z
      .object({
        /** Runs in the project checkout until stopped, e.g. `docker compose up -d && npm run build && npm start`. */
        start: z.string().min(1),
        url: z.string().url(),
        /** Cleans up after the start command's process is stopped, e.g. `docker compose down`. */
        stop: z.string().min(1).optional(),
      })
      .optional(),
    /** The coding agent that runs this project's jobs (src/runtimes/); Claude Code when unset. */
    orchestrator: z
      .object({ name: z.enum(RUNTIME_NAMES), model: z.string().min(1).optional() })
      .refine((o) => o.name !== "opencode" || o.model, {
        message: "opencode needs model: openrouter/<vendor>/<model>",
      })
      .default({ name: "claude" }),
    job_types: z.record(
      z.string(),
      z.object({
        description: z.string().min(1),
        roles: z.array(z.string()).min(1),
        max_implementers: z.number().int().min(0),
      }),
    ),
    escalation: z.object({ L1: z.literal("L2"), L2: z.literal("L3"), L3: z.literal("owner") }),
    triggers: z.object({
      review_rounds_exceeded: z.literal("escalate"),
      gate_failures_in_a_row: z.number().int().min(1),
      task_over_budget: z.literal("escalate"),
    }),
  })
  .superRefine((cfg, ctx) => {
    for (const [role, trial] of Object.entries(cfg.trials)) {
      if (role in cfg.roles || BUILT_IN_ROLES.has(role)) {
        ctx.addIssue({ code: "custom", path: ["trials", role], message: `"${role}" is already a core role` });
      }
      for (const jt of trial.job_types) {
        if (!(jt in cfg.job_types)) {
          ctx.addIssue({ code: "custom", path: ["trials", role], message: `unknown job type "${jt}"` });
        } else if ((cfg.job_types[jt]?.roles.length ?? 0) + 1 > cfg.caps.max_active_agents) {
          ctx.addIssue({
            code: "custom",
            path: ["trials", role],
            message: `adding it to "${jt}" exceeds caps.max_active_agents`,
          });
        }
      }
    }
    for (const [name, job] of Object.entries(cfg.job_types)) {
      if (job.max_implementers > cfg.caps.max_parallel_implementers) {
        ctx.addIssue({
          code: "custom",
          path: ["job_types", name],
          message: "max_implementers exceeds caps.max_parallel_implementers",
        });
      }
      if (job.roles.length > cfg.caps.max_active_agents) {
        ctx.addIssue({
          code: "custom",
          path: ["job_types", name],
          message: "more roles than caps.max_active_agents",
        });
      }
      for (const role of job.roles) {
        if (role in cfg.trials) {
          ctx.addIssue({
            code: "custom",
            path: ["job_types", name, "roles"],
            message: `"${role}" is on trial; only an eval trial may use it`,
          });
        } else if (!(role in cfg.roles) && !BUILT_IN_ROLES.has(role)) {
          ctx.addIssue({
            code: "custom",
            path: ["job_types", name, "roles"],
            message: `unknown role "${role}"`,
          });
        }
      }
    }
  });
export type Activation = z.infer<typeof ActivationSchema>;

export function loadActivation(root: string, path = "factory/activation.yml"): Activation {
  return ActivationSchema.parse(parse(readFileSync(join(root, path), "utf8")));
}

/** The caps a kickoff answer can set. */
export const CapsSchema = z.strictObject({
  job_max_usd: z.number().positive().optional(),
  daily_max_usd: z.number().positive().nullable().optional(),
  plan_max_percent: z.number().min(1).max(100).optional(),
});
export type Caps = z.infer<typeof CapsSchema>;

/** Sets caps in the home's activation.yml, comments kept; returns those that changed. Throws when they do not fit. */
export function setCaps(home: string, caps: Caps): string[] {
  const file = join(home, "activation.yml");
  const doc = parseDocument(readFileSync(file, "utf8"));
  const now: Record<string, unknown> = ActivationSchema.parse(doc.toJS()).budgets;
  const changed = Object.entries(caps).filter(([cap, to]) => to !== undefined && now[cap] !== to);
  if (!changed.length) return [];
  for (const [cap, to] of changed) doc.setIn(["budgets", cap], to);
  ActivationSchema.parse(doc.toJS());
  writeFileSync(file, doc.toString({ lineWidth: 0 }));
  return changed.map(([cap]) => cap);
}

/** Roles a job type uses, with their model and effort. */
export function rolesFor(cfg: Activation, jobType: string) {
  const job = cfg.job_types[jobType];
  if (!job) throw new Error(`unknown job type "${jobType}"; known: ${Object.keys(cfg.job_types).join(", ")}`);
  return job.roles.map((role) => {
    const level = cfg.roles[role];
    return { role, level, ...(level ? cfg.levels[level] : {}) };
  });
}

/** Roles referenced in the config (core and on trial) with no agent file in .claude/agents or the agent library. */
export function missingRoleFiles(cfg: Activation, root: string): string[] {
  return [...Object.keys(cfg.roles), ...Object.keys(cfg.trials)].filter(
    (r) =>
      !existsSync(join(root, ".claude/agents", `${r}.md`)) &&
      !existsSync(join(root, "factory/agent-library", `${r}.md`)),
  );
}

/**
 * The config an eval trial runs with: the trial role becomes a core role in its job types.
 * Used only for the eval copy of the factory, never written back to the repo.
 */
export function withTrialRole(cfg: Activation, role: string): Activation {
  const trial = cfg.trials[role];
  if (!trial) {
    const known = Object.keys(cfg.trials);
    throw new Error(`"${role}" is not on trial; trials: ${known.length ? known.join(", ") : "none"}`);
  }
  const job_types = Object.fromEntries(
    Object.entries(cfg.job_types).map(([name, job]) => [
      name,
      trial.job_types.includes(name) ? { ...job, roles: [...job.roles, role] } : job,
    ]),
  );
  const trials = Object.fromEntries(Object.entries(cfg.trials).filter(([r]) => r !== role));
  return ActivationSchema.parse({ ...cfg, roles: { ...cfg.roles, [role]: trial.level }, job_types, trials });
}
