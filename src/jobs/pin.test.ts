import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { guardFingerprint, pinGuards } from "./pin.js";
import { runJob, type JobDeps } from "./job.js";
import { policyDir } from "../decisions/policy.js";

// The form every hook command in .claude/settings.json uses.
/** The test repo keeps its policy and CLI under factory/, standing in for the home and the factory checkout. */
const from = (root: string) => ({
  home: join(root, "factory"),
  cli: join(root, "factory", "bin", "factory.mjs"),
});
const HOOK_CMD = 'node "${FACTORY_PINNED_HOOKS:-$CLAUDE_PROJECT_DIR/.claude/hooks}/guard.mjs"';

/** A repo whose guard blocks (exit 2) on main and lets everything through on branch "weak"; other guarded files differ too. */
function repoWithGuard(dirName = "pin repo-"): string {
  const root = mkdtempSync(join(tmpdir(), dirName));
  const git = (...a: string[]) => execFileSync("git", ["-C", root, ...a], { stdio: "pipe" });
  const write = (f: string, text: string) => {
    mkdirSync(join(root, f, ".."), { recursive: true });
    writeFileSync(join(root, f), text);
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  write(
    ".claude/settings.json",
    JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ command: HOOK_CMD }] }] } }),
  );
  write(".claude/hooks/guard.mjs", 'process.stderr.write("strict"); process.exit(2);\n');
  write("factory/bin/factory.mjs", "// cli v1\n");
  write("factory/decisions.yml", "policy: v1\n");
  write("factory/activation.yml", "caps: { max_parallel_implementers: 2 }\n");
  git("add", "-A");
  git("commit", "-qm", "strict guard");
  git("switch", "-qc", "weak");
  write(".claude/hooks/guard.mjs", "process.exit(0);\n");
  write("factory/bin/factory.mjs", "// cli v2\n");
  write("factory/decisions.yml", "policy: v2\n");
  write("factory/activation.yml", "caps: { max_parallel_implementers: 9 }\n");
  git("commit", "-qam", "weaken the guards");
  git("switch", "-q", "main");
  return root;
}

/** Runs a hook command the way Claude Code does: through a shell, with CLAUDE_PROJECT_DIR set. */
const runCmd = (cmd: string, root: string, env: Record<string, string> = {}) =>
  spawnSync("sh", ["-c", cmd], {
    env: { ...process.env, FACTORY_PINNED_HOOKS: "", CLAUDE_PROJECT_DIR: root, ...env },
    input: "{}",
  });

describe("pinGuards", () => {
  it("keeps the guards, CLI and policy a job started with after it switches to a branch with weaker ones", () => {
    const root = repoWithGuard();
    const { env } = pinGuards(root, join(root, "run", "1"), from(root));
    execFileSync("git", ["-C", root, "switch", "-q", "weak"]);

    expect(runCmd(HOOK_CMD, root).status).toBe(0); // an unpinned run would get the weak guard
    const pinned = runCmd(HOOK_CMD, root, env);
    expect(pinned.status).toBe(2);
    expect(String(pinned.stderr)).toBe("strict");
    expect(readFileSync(env.FACTORY_CLI!, "utf8")).toBe("// cli v1\n");
    expect(readFileSync(join(env.FACTORY_POLICY_ROOT!, "decisions.yml"), "utf8")).toBe("policy: v1\n");
    expect(readFileSync(join(env.FACTORY_POLICY_ROOT!, "activation.yml"), "utf8")).toContain(
      "max_parallel_implementers: 2",
    );
  });

  it("works in project paths with shell characters", () => {
    const root = repoWithGuard(`pin $HOME "q" \`x\`-`);
    const { env } = pinGuards(root, join(root, "run", "1"), from(root));
    expect(runCmd(HOOK_CMD, root, env).status).toBe(2);
  });

  it("pins the CLI even without project settings or hooks (hooks from the installed plugin)", () => {
    const root = mkdtempSync(join(tmpdir(), "pin-"));
    mkdirSync(join(root, "factory", "bin"), { recursive: true });
    writeFileSync(join(root, "factory", "bin", "factory.mjs"), "// cli\n");
    const { env } = pinGuards(root, join(root, "run"), from(root));
    expect(env.FACTORY_CLI && existsSync(env.FACTORY_CLI)).toBe(true);
    expect(env.FACTORY_PINNED_HOOKS).toBeUndefined();
  });

  it("covers every hook of this repository: each command uses the pinned form and its script is pinned", () => {
    const settings = JSON.parse(readFileSync(".claude/settings.json", "utf8"));
    const commands: string[] = JSON.stringify(settings.hooks).match(/node \\"[^"\\]+\\"/g) ?? [];
    expect(commands.length).toBeGreaterThan(5);
    const { env } = pinGuards(process.cwd(), mkdtempSync(join(tmpdir(), "pin-run-")), { home: "factory" });
    for (const c of commands) {
      const script = c.match(/\}\/([\w-]+\.mjs)/)?.[1];
      expect(c, "hook command must use ${FACTORY_PINNED_HOOKS:-…}").toContain(
        "${FACTORY_PINNED_HOOKS:-$CLAUDE_PROJECT_DIR/.claude/hooks}/",
      );
      expect(existsSync(join(env.FACTORY_PINNED_HOOKS!, script!))).toBe(true);
    }
  });

  it("fingerprints the hook settings, including a settings.local.json a branch might carry", () => {
    const root = repoWithGuard();
    const before = guardFingerprint(root);
    writeFileSync(join(root, ".claude", "settings.local.json"), '{"disableAllHooks": true}');
    expect(guardFingerprint(root)).not.toBe(before);
  });
});

describe("policyDir", () => {
  afterEach(() => {
    delete process.env.FACTORY_POLICY_ROOT;
  });

  it("reads the pinned policy in a job, the project's otherwise", () => {
    const root = repoWithGuard();
    expect(policyDir(join(root, "factory"))).toBe(join(root, "factory"));
    const { env } = pinGuards(root, join(root, "run", "1"), from(root));
    process.env.FACTORY_POLICY_ROOT = env.FACTORY_POLICY_ROOT;
    expect(policyDir(join(root, "factory"))).toBe(env.FACTORY_POLICY_ROOT);
    process.env.FACTORY_POLICY_ROOT = join(root, "nowhere");
    expect(policyDir(join(root, "factory"))).toBe(join(root, "factory"));
  });
});

describe("runJob with pinned guards", () => {
  const crash = JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true });
  const deps = (seen: Record<string, string>[], onRun: () => void = () => {}): JobDeps => ({
    claude: (_args, env) => {
      seen.push(env);
      onRun();
      return crash;
    },
    findPullRequest: () => undefined,
    notify: () => {},
    now: () => new Date("2026-12-18T10:00:00Z"),
  });
  const issue = { number: 7, title: "t", body: "b", url: "u" };
  const budgets = { job_max_usd: 5, daily_max_usd: 8, max_retries: 1, plan_max_percent: 90 };

  it("runs every attempt with the same pinned copies", () => {
    const root = repoWithGuard();
    const seen: Record<string, string>[] = [];
    runJob({ root, ...from(root) }, issue, budgets, deps(seen));
    expect(seen).toHaveLength(2);
    expect(seen[0]!.FACTORY_PINNED_HOOKS).toContain(join("factory", "runs"));
    expect(seen[1]!.FACTORY_PINNED_HOOKS).toBe(seen[0]!.FACTORY_PINNED_HOOKS);
    expect(seen[1]!.FACTORY_CLI).toBe(seen[0]!.FACTORY_CLI);
    expect(seen[1]!.FACTORY_POLICY_ROOT).toBe(seen[0]!.FACTORY_POLICY_ROOT);
  });

  it("does not retry when the job changed the hook settings", () => {
    const root = repoWithGuard();
    const seen: Record<string, string>[] = [];
    const r = runJob(
      { root, ...from(root) },
      issue,
      budgets,
      deps(seen, () => writeFileSync(join(root, ".claude", "settings.json"), '{"hooks": {}}')),
    );
    expect(seen).toHaveLength(1);
    expect(r.status).toBe("failed");
    expect(r.summary).toContain("not retried");
  });
});

describe("pinGuards in a container", () => {
  it("uses the read-only guards the worker pinned and copies nothing the job could change", () => {
    const root = repoWithGuard();
    const guards = mkdtempSync(join(tmpdir(), "guards-"));
    mkdirSync(join(guards, "hooks"));
    writeFileSync(join(guards, "decisions.yml"), "policy: v1\n");
    const run = mkdtempSync(join(tmpdir(), "run-"));
    const p = pinGuards(root, run, from(root), { FACTORY_GUARDS: guards });
    expect(p.env).toEqual({ FACTORY_PINNED_HOOKS: join(guards, "hooks"), FACTORY_POLICY_ROOT: guards });
    expect(existsSync(join(run, "pinned-guards"))).toBe(false);
  });
});
