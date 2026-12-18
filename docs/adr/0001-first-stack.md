# ADR-0001: TypeScript on Node.js is the first supported stack

- Status: accepted
- Date: 2026-12-18
- Decided by: Claude (owner delegated the choice; revisit when building starts)

## Context

The factory needs one stack to start with: for its own tooling (Telegram bridge, eval runner, budget checks) and as the first stack it builds software in. Supporting several stacks at once would spread the skills, CI gates and eval tasks thin.

## Decision

TypeScript (strict) on Node.js ≥ 22, with:

- npm workspaces-free single package, ES modules
- `tsc --noEmit` for type checks, ESLint (flat config) for linting, Prettier for formatting
- Vitest for tests
- Zod for validating config files and external input
- The Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) for headless runs and the Anthropic SDK (`@anthropic-ai/sdk`) for token counting

## Why

- Both Anthropic SDKs and the Claude Code harness have first-class TypeScript support.
- One language for the factory's own code and for the web apps it is most likely to build first.
- Strict types plus fast tests give the factory a strong automatic gate.

## Consequences

- The first `stack-*` skill is `stack-typescript`.
- Other stacks (Python, Go, mobile) are added later, each with its own skill, CI template and eval tasks.
