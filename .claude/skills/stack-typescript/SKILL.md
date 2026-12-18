---
name: stack-typescript
description: Conventions for TypeScript on Node.js projects built by the factory (ADR-0001). Use when creating or changing TypeScript code, scaffolding a new TypeScript project, adding dependencies, or setting up its CI.
---

# Stack: TypeScript on Node.js

## Project shape

```
package.json        "type": "module", engines node >= 22, scripts below
tsconfig.json       strict, NodeNext, noUncheckedIndexedAccess, noEmit (use tsx to run)
eslint.config.js    @eslint/js + typescript-eslint recommended, node globals
src/                code; tests next to it as *.test.ts
scripts/            CLI entry points (tsx)
```

Scripts every project has: `format`, `format:check`, `lint`, `typecheck`, `test`, `check` (all gates). CI runs `npm ci` then `npm run check`.

## Code

- ES modules; import local files with the `.js` extension (`./budgets.js`).
- Validate every boundary with Zod and derive types with `z.infer`; no hand-written duplicate types.
- Prefer plain functions and data over classes; inject I/O (clock, fetch, fs root) so tests stay offline.
- Errors: throw `Error` with a message that says what to do; never swallow errors silently.
- Async: `async`/`await`, no floating promises; set timeouts on network calls (`AbortSignal.timeout`).
- Node built-ins with the `node:` prefix (`node:fs`, `node:path`). `fs.globSync` for file patterns.
- No `any`; use `unknown` and narrow. No non-null assertions to silence the compiler.

## Libraries

| Need        | Use                                                   | Avoid                   |
| ----------- | ----------------------------------------------------- | ----------------------- |
| Validation  | `zod`                                                 | hand-rolled checks      |
| YAML        | `yaml`                                                | `js-yaml`               |
| Tests       | `vitest`                                              | jest                    |
| HTTP client | built-in `fetch`                                      | axios, request          |
| Run TS      | `tsx`                                                 | ts-node                 |
| Claude      | `@anthropic-ai/sdk`, `@anthropic-ai/claude-agent-sdk` | OpenAI-compatible shims |

A new runtime dependency needs an owner decision; dev tools inside this table do not.

## Commands

```sh
npm ci && npm run check   # same as CI
npx tsx scripts/<name>.ts # run a script
```
