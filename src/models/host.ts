// The project's coding agent as a model provider: `host/strong`, `host/mid` and `host/cheap` go to the agent's own
// models on its own login (the owner's subscription), so text and image calls need no key and no OpenRouter credit.
import { hostModel, RUNTIMES } from "../runtimes/index.js";
import type { RuntimeName } from "../runtimes/runtime.js";
import { type ModelProvider, modelUsageLog, providerFromEnv, withUsageLog } from "./gateway.js";

export function hostProvider(host: RuntimeName, env: NodeJS.ProcessEnv = process.env): ModelProvider {
  const provider: ModelProvider = {
    name: host,
    async chat(req) {
      const { ask } = RUNTIMES[host];
      if (!ask) throw new Error(`the ${host} agent answers no single questions yet`);
      return ask({ ...req, model: hostModel(host, req.model.replace(/^host\//, "")) });
    },
  };
  return withUsageLog(provider, modelUsageLog(env));
}

/**
 * `host/...` models go to the agent, all others to the configured provider. That one is created on first use, so a
 * missing OpenRouter key only fails a call that needs it. A provider chosen by hand (fake, local) gets every call.
 */
export function providerWithHost(host: RuntimeName, env: NodeJS.ProcessEnv = process.env): ModelProvider {
  if (env.FACTORY_MODEL_PROVIDER && env.FACTORY_MODEL_PROVIDER !== "openrouter") return providerFromEnv(env);
  const agent = hostProvider(host, env);
  let other: ModelProvider | undefined;
  return {
    name: `${host}+openrouter`,
    async chat(req) {
      return req.model.startsWith("host/") ? agent.chat(req) : (other ??= providerFromEnv(env)).chat(req);
    },
  };
}
