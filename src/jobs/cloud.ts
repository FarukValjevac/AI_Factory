// Headless jobs start `claude -p`. In a Claude cloud session that program is not signed in: only the session itself is.
import { isCloudSession } from "../telegram/client.js";

/** Why no headless job can start here; undefined when one can. A sign-in of its own in the environment is enough. */
export function headlessProblem(env = process.env): string | undefined {
  if (!isCloudSession(env) || env.ANTHROPIC_API_KEY || env.CLAUDE_CODE_OAUTH_TOKEN) return undefined;
  return "Headless jobs do not run in a Claude cloud session: `claude -p` is not signed in there. Work the issue in the session with /factory:run <issue> or /factory:start.";
}
