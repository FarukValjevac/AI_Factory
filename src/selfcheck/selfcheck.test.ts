import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { selfcheck, SelfcheckSchema, type Selfcheck } from "./selfcheck.js";

// A tiny project: a function, a test that checks one case, and a dependency folder that is not committed.
const CALC = "export const total = (a, b) => (a > b ? a - b : 0);\n// rounding: none\n";
const TEST = `import { total } from "./calc.mjs";
if (total(5, 3) !== 2 || total(3, 5) !== 0) { console.error("wrong total"); process.exit(1); }
`;

let root: string;
const git = (...a: string[]) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8" });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "selfcheck-test-"));
  writeFileSync(join(root, "calc.mjs"), CALC);
  writeFileSync(join(root, "test.mjs"), TEST);
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  mkdirSync(join(root, "node_modules"));
  writeFileSync(join(root, "node_modules", "dep.txt"), "installed");
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "init");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const cfg = (
  defects: Selfcheck["defects"],
  check = "node test.mjs && test -f node_modules/dep.txt",
): Selfcheck => SelfcheckSchema.parse({ check, timeout_seconds: 30, defects });

const flip = { id: "flip", file: "calc.mjs", find: "a > b", replace: "a >= b", why: "equal amounts owe" };
const sign = { id: "sign", file: "calc.mjs", find: "a - b", replace: "b - a", why: "negative totals" };
const comment = { id: "comment", file: "calc.mjs", find: "none", replace: "half-up", why: "only a comment" };

describe("gate self-check", () => {
  it("reports caught and escaped defects", () => {
    const r = selfcheck(root, cfg([sign, flip, comment]));
    expect(r.caught).toEqual(["sign"]);
    // a >= b gives 0 for equal amounts either way, and the test has no equal case: a real gap
    expect(r.escaped).toEqual(["flip", "comment"]);
    expect(r.status).toBe("escapes");
    expect(r.results[0]?.run.tail).toContain("wrong total");
  });

  it("is all_caught when every defect turns the check red", () => {
    expect(selfcheck(root, cfg([sign])).status).toBe("all_caught");
  });

  it("leaves the project checkout, its dependencies and the temp folder untouched", () => {
    const before = readdirSync(tmpdir()).filter((f) => f.startsWith("factory-selfcheck-")).length;
    writeFileSync(join(root, "calc.mjs"), CALC + "// uncommitted edit\n");
    selfcheck(root, cfg([sign, flip]));
    expect(readFileSync(join(root, "calc.mjs"), "utf8")).toBe(CALC + "// uncommitted edit\n");
    expect(readFileSync(join(root, "node_modules", "dep.txt"), "utf8")).toBe("installed");
    expect(git("worktree", "list").trim().split("\n")).toHaveLength(1);
    expect(git("branch", "--format=%(refname:short)").trim().split("\n")).toHaveLength(1);
    expect(readdirSync(tmpdir()).filter((f) => f.startsWith("factory-selfcheck-")).length).toBe(before);
  });

  it("uses the committed tree, not uncommitted edits", () => {
    writeFileSync(join(root, "test.mjs"), "process.exit(1)\n"); // a broken working copy must not matter
    expect(selfcheck(root, cfg([sign])).status).toBe("all_caught");
  });

  it("refuses a red baseline", () => {
    expect(() => selfcheck(root, cfg([sign], "exit 3"))).toThrow(/red without any defect/);
  });

  it("refuses defects that do not apply exactly once, before running anything", () => {
    const twice = { id: "twice", file: "calc.mjs", find: "a", replace: "c", why: "ambiguous" };
    const missing = { id: "missing", file: "nope.mjs", find: "x", replace: "y", why: "no file" };
    expect(() => selfcheck(root, cfg([twice, missing], "exit 3"))).toThrow(
      /occurs \d+ times[\s\S]*nope.mjs not found/,
    );
  });

  it("validates the config", () => {
    expect(() => cfg([flip, flip])).toThrow(/duplicate id/);
    expect(() => cfg([{ ...flip, file: "../outside.js" }])).toThrow(/inside the project/);
    expect(() => cfg([{ ...flip, replace: flip.find }])).toThrow(/replace equals find/);
    expect(() => cfg([])).toThrow();
  });

  it("counts a timeout as caught (a defect that hangs the tests is noticed)", () => {
    const hang = {
      id: "hang",
      file: "test.mjs",
      find: 'import { total } from "./calc.mjs";',
      replace: "while (true) {}",
      why: "hangs",
    };
    const c = SelfcheckSchema.parse({ check: "node test.mjs", timeout_seconds: 2, defects: [hang] });
    const r = selfcheck(root, c);
    expect(r.results[0]?.run.timedOut).toBe(true);
    expect(r.status).toBe("all_caught");
    expect(existsSync(root)).toBe(true);
  });
});
