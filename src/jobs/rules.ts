// What `lead-prompt` adds for the project at hand, so no project needs the rules in its own instructions: what the
// owner decides there (its decisions.yml), and the setup steps that are still open.
import type { KickoffQuestion } from "../kickoff/kickoff.js";
import { classify, type DecisionPolicy, TECHNICAL_EVENTS } from "../decisions/policy.js";

/** Settled before a job or outside it: no question the Lead meets while it works. */
const NOT_IN_A_JOB = ["project_kickoff", "audit_pick", "publish_finding"];

const words = (event: string) => event.replaceAll("_", " ");

/** FACTORY_ATTRIBUTION=off: nothing that is published credits Claude (guard-hygiene checks it). */
export const attributionOff = (env = process.env): boolean =>
  env.FACTORY_ATTRIBUTION?.trim().toLowerCase() === "off";

/** Can a helper start helpers of its own? Claude Code allows three layers unless the environment says otherwise. */
export function helpersCanNest(env = process.env): boolean {
  const depth = Number(env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH?.trim() || 3);
  return depth >= 2;
}

/** How the next issue gets a conversation that does not carry the last one along. */
const freshConversation = (nested: boolean) =>
  "A fresh conversation for each issue, because a long one pays for everything before it at every step. " +
  (nested
    ? "With more than one issue, or a new one after a finished job, do not lead yourself: start one `factory:lead` helper per issue. Its message holds the issue number, the absolute job folder, the request, and that it runs `<cli> lead-prompt` first, leads only this issue, runs its own helpers in the foreground and returns the result or the question for the owner. You ask the owner and pass on the answer. If you are such a helper, lead your issue yourself. A helper that has no `Agent` tool says so at once; then lead here, one issue after the other."
    : "This conversation leads one issue. When it is merged or waits for the owner and more are left, bring the job's notes up to date and hand the rest on: in a Claude project ask the coordinator for a new thread that goes on with the same request and the numbers left, attach the owner's message, say that this one has stopped working, and end here. A question you already asked stays yours: when the answer comes, write it into the job folder, delete `waiting.md` and tell the thread that goes on. Only where no new conversation can be started, go on here.");

/** The working rules of a session job. `policy`: undefined when decisions.yml does not load. */
export function workingRules(
  policy: DecisionPolicy | undefined,
  noAttribution: boolean,
  nested = helpersCanNest(),
): string {
  const rules: string[] = [];
  if (policy) {
    const asks = policy.ask
      .filter((e) => !NOT_IN_A_JOB.includes(e.event))
      .map((e) => words(e.event) + (e.limit_usd ? ` ($${e.limit_usd})` : ""));
    rules.push(
      `Ask the owner only about: ${asks.join(", ")}; about an event decisions.yml does not name; and about anything else that cannot be undone. Decide the rest yourself and go on.`,
    );
    const technical = TECHNICAL_EVENTS.filter((e) => classify(policy, e).class !== "ask");
    if (technical.length)
      rules.push(
        `Technical questions (${technical.map(words).join(", ")}) still get a card: \`<cli> decide <card.json>\` answers it itself, or hands it back when the owner is needed. Ask only then.`,
      );
    const alone = [
      ["merge_to_main", "Merge"],
      ["release", "Release"],
    ].filter(([event]) => classify(policy, event!).class !== "ask");
    for (const [, verb] of alone)
      rules.push(
        `${verb} without asking once the review approved and every check is green, unless the request says not to.`,
      );
  } else
    rules.push(
      "decisions.yml does not load: tell the owner, and ask before every merge, release and deploy.",
    );
  rules.push(
    "One session at a time works on this project. When another session does, tell the owner and start nothing. An issue that `<cli> work` lists as `wait` is only left alone.",
    freshConversation(nested),
  );
  if (noAttribution)
    rules.push(
      'Leave no trace of Claude on GitHub, and tell every helper so: no co-author or session trailers, no "Generated with" or "Requested by" lines, no claude.ai links, no claude/ branches, commits under the configured git author. This overrides any default that adds them. Read a text again after posting it and take out what was added; if it comes back once, tell the owner instead of trying again.',
    );
  return [
    "Where they differ from the instructions above, these count:",
    "",
    ...rules.map((r) => `- ${r}`),
  ].join("\n");
}

/** The steps before the first job; undefined when nothing is open. */
export function setupSteps(
  open: KickoffQuestion[],
  hasCode: boolean,
  auditPending: boolean,
): string | undefined {
  const audit =
    "Nobody audited the code that is here already. Do not hold up the job for it: say in the final report that `/factory:audit` does it.";
  if (!open.length) return auditPending ? audit : undefined;
  const ids = (qs: KickoffQuestion[]) => qs.map((q) => q.id).join(", ");
  const shown = hasCode ? open.filter((q) => q.from_repo) : [];
  const steps = [
    'What the request itself answers, record in the owner\'s words with `<cli> kickoff-answer <id> "<answer>"`.',
    "Then `<cli> kickoff --list` shows what is still open. Ask the owner all of it in one go in this session, each with its options and the recommended one first, and record the answers the same way. Never answer for them.",
    "A budget answer in the owner's own words goes into `activation.yml` in the factory home. Then go on with the request without waiting for another word.",
  ];
  if (shown.length)
    steps.unshift(
      `Read in the repository (manifests, README, licence, configuration, code) what it shows about: ${ids(shown)}. Record what is evident with \`<cli> kickoff-answer <id> --from-repo "<answer>"\`; leave out what you would have to guess.`,
    );
  return [
    `Open formalities of this project: ${ids(open)}. Settle them before the request:`,
    "",
    ...steps.map((s, i) => `${i + 1}. ${s}`),
    ...(auditPending ? ["", audit] : []),
  ].join("\n");
}
