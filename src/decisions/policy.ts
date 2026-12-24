import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isSeq, parse, parseDocument } from "yaml";
import { z } from "zod";

const EventName = z.string().regex(/^[a-z][a-z0-9_]*$/, "events are snake_case");

/** Events a project can never hand to the factory: always the owner's (docs/decision-policies.md). */
export const NEVER_DELEGATED = ["deploy", "delete_data", "security_exception"];

/** Questions about how to build: once the policy hands them over, `decide` takes the recommended option (#475). */
export const TECHNICAL_EVENTS = ["architecture_choice", "escalation", "context_contradiction"];

export const DecisionPolicySchema = z
  .object({
    defaults: z.object({
      unknown_event: z.literal("ask"),
      timeout_minutes: z.number().int().positive(),
      on_timeout: z.literal("pause"),
    }),
    ask: z.array(
      z.object({
        event: EventName,
        why: z.string().min(1),
        timeout_minutes: z.number().int().positive().optional(),
        limit_usd: z.number().positive().optional(),
      }),
    ),
    fyi: z.array(z.object({ event: EventName })),
    never: z.array(z.object({ event: EventName })),
  })
  .superRefine((p, ctx) => {
    const seen = new Map<string, string>();
    for (const cls of ["ask", "fyi", "never"] as const) {
      for (const { event } of p[cls]) {
        const prev = seen.get(event);
        if (prev)
          ctx.addIssue({ code: "custom", path: [cls], message: `"${event}" is in both ${prev} and ${cls}` });
        seen.set(event, cls);
        if (cls !== "ask" && NEVER_DELEGATED.includes(event))
          ctx.addIssue({
            code: "custom",
            path: [cls],
            message: `"${event}" is always the owner's: keep it in ask`,
          });
      }
    }
  });
export type DecisionPolicy = z.infer<typeof DecisionPolicySchema>;

export type DecisionClass = "ask" | "fyi" | "never";

export interface Classification {
  event: string;
  class: DecisionClass;
  timeoutMinutes: number;
  why?: string;
  limitUsd?: number;
}

/**
 * The folder whose decisions.yml and activation.yml count: the copies a headless job pinned at its start
 * (src/jobs/pin.ts), else the project's factory home.
 */
export function policyDir(home: string): string {
  const pinned = process.env.FACTORY_POLICY_ROOT;
  return pinned && existsSync(join(pinned, "decisions.yml")) ? pinned : home;
}

/** The decision policy of a project's factory home (or the pinned copy). */
export function loadHomePolicy(home: string): DecisionPolicy {
  return loadDecisionPolicy(policyDir(home), "decisions.yml");
}

export function loadDecisionPolicy(root: string, path = "factory/decisions.yml"): DecisionPolicy {
  return DecisionPolicySchema.parse(parse(readFileSync(join(root, path), "utf8")));
}

/** Every event the policy names, in any class. */
export function policyEvents(policy: DecisionPolicy): Set<string> {
  return new Set([...policy.ask, ...policy.fyi, ...policy.never].map((e) => e.event));
}

/**
 * Moves events to another class in the home's decisions.yml, keeping the owner's other settings and comments.
 * Returns the events that changed. A policy that would not load (NEVER_DELEGATED) is refused and nothing is written.
 */
export function setEventClasses(home: string, classes: Record<string, DecisionClass>, why: string): string[] {
  const file = join(home, "decisions.yml");
  const doc = parseDocument(readFileSync(file, "utf8"));
  const current = DecisionPolicySchema.parse(doc.toJS());
  const changed: string[] = [];
  for (const [event, to] of Object.entries(classes)) {
    const from = (["ask", "fyi", "never"] as const).find((c) => current[c].some((e) => e.event === event));
    if (from === to) continue;
    if (from) {
      doc.deleteIn([from, current[from].findIndex((e) => e.event === event)]);
      current[from].splice(
        current[from].findIndex((e) => e.event === event),
        1,
      );
    }
    const list = doc.get(to);
    if (isSeq(list)) list.flow = false;
    doc.addIn([to], doc.createNode(to === "ask" ? { event, why } : { event }));
    changed.push(event);
  }
  if (!changed.length) return changed;
  DecisionPolicySchema.parse(doc.toJS());
  writeFileSync(file, doc.toString({ lineWidth: 0 }));
  return changed;
}

/** Classifies an event. Unknown events are `ask`: when in doubt, the owner decides. */
export function classify(policy: DecisionPolicy, event: string): Classification {
  const timeout = policy.defaults.timeout_minutes;
  const ask = policy.ask.find((e) => e.event === event);
  if (ask) {
    return {
      event,
      class: "ask",
      timeoutMinutes: ask.timeout_minutes ?? timeout,
      why: ask.why,
      ...(ask.limit_usd ? { limitUsd: ask.limit_usd } : {}),
    };
  }
  if (policy.fyi.some((e) => e.event === event)) return { event, class: "fyi", timeoutMinutes: 0 };
  if (policy.never.some((e) => e.event === event)) return { event, class: "never", timeoutMinutes: 0 };
  return { event, class: policy.defaults.unknown_event, timeoutMinutes: timeout, why: "Unknown event" };
}
