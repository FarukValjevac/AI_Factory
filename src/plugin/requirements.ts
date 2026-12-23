// What the factory needs on this machine, and one sentence per missing thing that says what to do.
// Node.js itself is checked by the SessionStart hook (plugin/hooks.json): without it no code here runs.
import { spawnSync } from "node:child_process";

/** The oldest GitHub CLI with every field the factory reads (closingIssuesReferences in `gh pr list`). */
export const MIN_GH: [number, number] = [2, 72];

export type GhRunner = (...args: string[]) => { status: number | null; stdout: string | null };
const runGh: GhRunner = (...args) => spawnSync("gh", args, { encoding: "utf8", timeout: 30_000 });

/** Why GitHub cannot be used from here, or undefined. Asks only the local tool, no network. */
export function githubProblem(run: GhRunner = runGh): string | undefined {
  const version = run("--version");
  if (version.status !== 0)
    return "The GitHub CLI (gh) is missing. Install it from https://cli.github.com, then run: gh auth login";
  const [, major, minor] = /(\d+)\.(\d+)/.exec(version.stdout ?? "") ?? [];
  const older = Number(major) < MIN_GH[0] || (Number(major) === MIN_GH[0] && Number(minor) < MIN_GH[1]);
  if (older)
    return `The GitHub CLI (gh) is version ${major}.${minor}, the factory needs ${MIN_GH.join(".")} or newer. Install it from https://cli.github.com (the packages of some Linux distributions are older).`;
  if (run("auth", "token", "--hostname", "github.com").status !== 0)
    return "The GitHub CLI is not logged in. Run: gh auth login";
  return undefined;
}

export const NO_REMOTE =
  "This project has no GitHub remote named origin. Create the repository with: gh repo create --private --source . (or add an existing one: git remote add origin <url>)";

/** Everything that is missing before the factory can work on issues here. */
export const missingRequirements = (repo: string | undefined, run?: GhRunner): string[] =>
  [githubProblem(run), repo ? undefined : NO_REMOTE].filter((p) => p !== undefined);
