import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const plugin = JSON.parse(readFileSync(".claude-plugin/plugin.json", "utf8")) as {
  agents: string[];
  hooks: string;
};
const settings = JSON.parse(readFileSync(".claude/settings.json", "utf8")) as {
  hooks: Record<string, unknown>;
};
const pluginHooks = JSON.parse(readFileSync(plugin.hooks, "utf8")) as { hooks: Record<string, unknown> };

describe("plugin manifest", () => {
  it("ships every role", () => {
    expect([...plugin.agents].sort()).toEqual(
      globSync(".claude/agents/*.md")
        .map((f) => `./${f}`)
        .sort(),
    );
  });

  it("ships the same hooks as this repo, pointed at the plugin root", () => {
    const asPlugin = JSON.stringify(settings.hooks).replaceAll(
      "${FACTORY_PINNED_HOOKS:-$CLAUDE_PROJECT_DIR/.claude/hooks}/",
      "${CLAUDE_PLUGIN_ROOT}/.claude/hooks/",
    );
    expect(JSON.stringify(pluginHooks.hooks)).toBe(asPlugin);
  });
});
