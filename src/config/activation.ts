import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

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
        /** Dollar cap for all jobs started on one calendar day (UTC). */
        daily_max_usd: z.number().positive(),
        /** Re-runs after a crash. Budget stops and owner pauses are never retried. */
        max_retries: z.number().int().min(0).max(3),
      })
      .refine((b) => b.job_max_usd <= b.daily_max_usd, { message: "job_max_usd exceeds daily_max_usd" }),
    levels: z.record(
      Level,
      z.object({
        model: z.enum(["opus", "sonnet", "haiku", "fable"]),
        effort: z.enum(["low", "medium", "high", "xhigh", "max"]),
      }),
    ),
    roles: z.record(z.string(), Level),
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
        if (!(role in cfg.roles) && !BUILT_IN_ROLES.has(role)) {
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

/** Roles a job type uses, with their model and effort. */
export function rolesFor(cfg: Activation, jobType: string) {
  const job = cfg.job_types[jobType];
  if (!job) throw new Error(`unknown job type "${jobType}"; known: ${Object.keys(cfg.job_types).join(", ")}`);
  return job.roles.map((role) => {
    const level = cfg.roles[role];
    return { role, level, ...(level ? cfg.levels[level] : {}) };
  });
}

/** Roles referenced in the config that have no agent file. */
export function missingRoleFiles(cfg: Activation, root: string): string[] {
  return Object.keys(cfg.roles).filter((r) => !existsSync(join(root, ".claude/agents", `${r}.md`)));
}
