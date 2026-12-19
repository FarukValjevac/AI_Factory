import { describe, expect, it } from "vitest";
import {
  checkoutWarning,
  cleanupCompose,
  leftoverCompose,
  parseComposeLs,
  type ComposeProject,
  type DockerDeps,
} from "./hygiene.js";

const ROOT = "/work/app";
const p = (Name: string, ConfigFiles: string, Status = "running(2)"): ComposeProject => ({
  Name,
  Status,
  ConfigFiles,
});
// Before the run: the project's own stack and an unrelated project of the owner.
const BEFORE = [p("app", `${ROOT}/docker-compose.yml`), p("other", "/elsewhere/other/compose.yaml")];

describe("leftover compose projects", () => {
  it("parses docker compose ls json", () => {
    expect(parseComposeLs(JSON.stringify(BEFORE))).toEqual(BEFORE);
    expect(parseComposeLs("")).toBeUndefined();
    expect(parseComposeLs('{"Name":"x"}')).toBeUndefined();
  });

  it("removes only new projects from inside the checkout, not its root", () => {
    const after = [
      ...BEFORE,
      p("agent-a9bd9225a88447013", `${ROOT}/.claude/worktrees/agent-a9bd9225a88447013/docker-compose.yml`),
      p("wt-review-3", `${ROOT}/.claude/worktrees/wt-review-3/docker-compose.yml`, "exited(1)"),
      p("infra", `${ROOT}/infra/compose.yaml`),
      p("app-copy", `${ROOT}/docker-compose.yml`), // the root's stack under another name
      p("unrelated", "/elsewhere/new/compose.yaml"),
      p("prefix", "/work/app-other/docker-compose.yml"), // a sibling folder whose name starts like the root
      p("mixed", `${ROOT}/.claude/worktrees/x/compose.yaml,/elsewhere/override.yaml`),
      p("noconfig", ""),
    ];
    expect(leftoverCompose(BEFORE, after, [ROOT])).toEqual([
      "agent-a9bd9225a88447013",
      "wt-review-3",
      "infra",
    ]);
  });

  it("matches the checkout's real path too", () => {
    const after = [...BEFORE, p("wt", "/real/app/.claude/worktrees/wt/compose.yaml")];
    expect(leftoverCompose(BEFORE, after, [ROOT])).toEqual([]);
    expect(leftoverCompose(BEFORE, after, [ROOT, "/real/app"])).toEqual(["wt"]);
  });

  it("brings the leftovers down and never throws", () => {
    const down: string[] = [];
    const after = [
      ...BEFORE,
      p("a", `${ROOT}/.claude/worktrees/a/compose.yaml`),
      p("b", `${ROOT}/w/b/compose.yaml`),
    ];
    const docker: DockerDeps = {
      list: () => after,
      down: (n) => {
        if (n === "a") throw new Error("docker failed");
        down.push(n);
      },
    };
    expect(cleanupCompose(docker, BEFORE, [ROOT])).toEqual(["b"]);
    expect(down).toEqual(["b"]);
    // Docker absent before or after the run: nothing to do.
    expect(cleanupCompose(docker, undefined, [ROOT])).toEqual([]);
    expect(cleanupCompose({ ...docker, list: () => undefined }, BEFORE, [ROOT])).toEqual([]);
    const throwing = () => {
      throw new Error("no docker");
    };
    expect(cleanupCompose({ list: throwing, down: throwing }, BEFORE, [ROOT])).toEqual([]);
  });
});

describe("main checkout warning", () => {
  it("warns about a switched branch or a dirty tree, and only then", () => {
    expect(checkoutWarning({ branch: "main", defaultBranch: "main", porcelain: "" })).toBeUndefined();
    expect(checkoutWarning(undefined)).toBeUndefined();
    expect(checkoutWarning({ branch: "39-expenses", defaultBranch: "main", porcelain: "" })).toBe(
      "⚠️ The main checkout is on branch 39-expenses, not main. Check it before the next job.",
    );
    expect(
      checkoutWarning({
        branch: "39-expenses",
        defaultBranch: "main",
        porcelain: "?? draft.md\n M src/a.ts\n",
      }),
    ).toBe(
      "⚠️ The main checkout is on branch 39-expenses, not main and has 2 uncommitted or untracked file(s). Check it before the next job.",
    );
  });
});
