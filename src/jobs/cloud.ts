// Headless jobs start `claude -p`. In a Claude cloud session that program is not signed in, the machine pauses when
// nobody uses it, and nobody can answer a waiting question on Telegram: jobs run in the session itself.
import { isCloudSession } from "../telegram/client.js";

/** Why no headless job can start here; undefined when one can. */
export const headlessProblem = (env = process.env): string | undefined =>
  isCloudSession(env)
    ? "Headless jobs do not run in a Claude cloud session. Work the issue in the session with /factory:run <issue> or /factory:start."
    : undefined;
