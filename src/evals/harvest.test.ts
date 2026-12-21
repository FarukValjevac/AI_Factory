import { describe, expect, it } from "vitest";
import { importCandidates, unnamedImports } from "./harvest.js";

describe("importCandidates", () => {
  it("maps a .js import to its TypeScript source", () => {
    expect(importCandidates("server/src/__tests__/a.test.ts", "../lib/x.js")).toContain(
      "server/src/lib/x.ts",
    );
  });
});

describe("unnamedImports", () => {
  const base = new Set(["server/src/lib/crypto.ts", "server/src/services/old.ts"]);
  const exists = (p: string) => base.has(p);
  const tests = [
    {
      file: "server/src/__tests__/routes/c.test.ts",
      content: [
        "import { encrypt } from '../../lib/crypto.js';",
        "import { buildCatalog } from '../../services/codex-catalog.js';",
        "import { BASE } from '../../services/codex-base-instructions.js';",
        "import { vi } from 'vitest';",
        "const m = await import('../../services/late.js');",
      ].join("\n"),
    },
  ];

  it("lists new modules the prompt does not name, and skips existing or named ones", () => {
    expect(unnamedImports(tests, exists, "Build it in server/src/services/codex-catalog.ts")).toEqual([
      "server/src/services/codex-base-instructions.js",
      "server/src/services/late.js",
    ]);
  });

  it("is empty when every new module is named", () => {
    expect(unnamedImports(tests, exists, "codex-catalog, codex-base-instructions and late")).toEqual([]);
  });
});
