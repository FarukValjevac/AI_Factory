// Keeps a project's home on the factory's newest defaults without touching what the owner changed. The defaults the
// home was last given are kept in state/defaults/: a value that still equals them was never edited, so it may follow.
import { globSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { type Document, isCollection, parse, parseDocument } from "yaml";
import { ActivationSchema } from "../config/activation.js";
import { DecisionPolicySchema, policyEvents } from "../decisions/policy.js";
import { home as homePaths } from "../projects/home.js";

type Tree = Record<string, unknown>;
const isTree = (v: unknown): v is Tree => typeof v === "object" && v !== null && !Array.isArray(v);
const read = (f: string) =>
  statSync(f, { throwIfNoEntry: false })?.isFile() ? readFileSync(f, "utf8") : undefined;

/** Money, permissions and the agent are the owner's: missing entries are added, existing ones never follow a new default. */
const OWNERS = ["budgets", "jobs", "orchestrator"];

function mergeActivation(
  doc: Document,
  next: Tree,
  was: Tree | undefined,
  path: string[],
  changed: string[],
) {
  for (const [key, value] of Object.entries(next)) {
    const at = [...path, key];
    const old = was?.[key];
    const mine =
      (doc.toJS() as Tree | null) && at.reduce<unknown>((t, k) => (isTree(t) ? t[k] : undefined), doc.toJS());
    if (mine === undefined) {
      // In the last defaults but not here: the owner removed it.
      if (old !== undefined) continue;
    } else if (isTree(value) && isTree(mine)) {
      mergeActivation(doc, value, isTree(old) ? old : undefined, at, changed);
      continue;
    } else if (OWNERS.includes(at[0]!) || isDeepStrictEqual(mine, value) || !isDeepStrictEqual(mine, old))
      continue;
    const node = doc.createNode(value);
    const before = doc.getIn(at);
    // A list written on one line stays on one line.
    if (isCollection(before) && isCollection(node)) node.flow = before.flow;
    doc.setIn(at, node);
    changed.push(`activation.yml: ${at.join(".")}`);
  }
}

/** Adds the events the home's policy does not name; how the owner classified the others stays. */
function mergeDecisions(doc: Document, next: string, changed: string[]) {
  const known = policyEvents(DecisionPolicySchema.parse(doc.toJS()));
  const policy = DecisionPolicySchema.parse(parse(next));
  for (const cls of ["ask", "fyi", "never"] as const)
    for (const entry of policy[cls])
      if (!known.has(entry.event)) {
        doc.addIn([cls], doc.createNode(entry));
        changed.push(`decisions.yml: ${entry.event} (${cls})`);
      }
}

/** Brings `home` up to the defaults in `source` (the factory/ folder); returns what changed, one line each. */
export function refreshHome(source: string, home: string): string[] {
  const base = join(homePaths.state(home), "defaults");
  const changed: string[] = [];
  const put = (file: string, text: string) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  for (const rel of globSync("{templates,golden-examples}/**/*.{md,yml}", { cwd: source })) {
    const next = readFileSync(join(source, rel), "utf8");
    const mine = read(join(home, rel));
    if (mine === undefined || (mine !== next && mine === read(join(base, rel)))) {
      put(join(home, rel), next);
      changed.push(rel);
    }
    put(join(base, rel), next);
  }
  for (const file of ["activation.yml", "decisions.yml"]) {
    const next = read(join(source, file));
    const mine = read(join(home, file));
    if (next === undefined || mine === undefined) continue;
    const found: string[] = [];
    try {
      const doc = parseDocument(mine);
      if (!isTree(doc.toJS())) continue;
      if (file === "activation.yml") {
        const was: unknown = parse(read(join(base, file)) ?? "");
        mergeActivation(doc, parse(next) as Tree, isTree(was) ? was : undefined, [], found);
        ActivationSchema.parse(doc.toJS());
      } else mergeDecisions(doc, next, found);
      if (found.length) put(join(home, file), doc.toString({ lineWidth: 0 }));
    } catch (e) {
      // A file that does not load is left alone; the command that needs it says what is wrong with it.
      console.error(`${file} in ${home} was not updated: ${(e as Error).message.slice(0, 300)}`);
      continue;
    }
    changed.push(...found);
    put(join(base, file), next);
  }
  return changed;
}
