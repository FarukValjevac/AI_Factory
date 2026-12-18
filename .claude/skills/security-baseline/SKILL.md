---
name: security-baseline
description: Security checklist for writing and reviewing code. Use when a change touches secrets or configuration, user input, authentication or authorization, files or shell commands, dependencies, logging, or anything exposed to a network. The Reviewer runs it on every diff.
---

# Security baseline

Go through every section that applies to the change. Each "no" is a finding.

## Secrets

- [ ] No keys, tokens or passwords in code, tests, fixtures, logs, issues or PR text.
- [ ] Configuration comes from environment variables, documented by name in `.env.example`.
- [ ] Secrets never appear in error messages or decision cards.

## Input

- [ ] All external input (HTTP, CLI args, files, webhooks, LLM output) is validated with a schema (Zod) at the boundary.
- [ ] Shell commands use argument arrays (`execFile`, `spawn`), never string concatenation with input.
- [ ] SQL uses parameters; HTML output is escaped; paths from input are resolved and checked against an allowed root.

## Access

- [ ] Every endpoint or command that changes data checks who is asking.
- [ ] Deny by default; allowlists over blocklists (e.g. Telegram user IDs).
- [ ] Least privilege for tokens, CI permissions and agent tools.

## Dependencies

- [ ] A new dependency is justified, maintained, and needs an owner decision (`factory/decisions.yml`).
- [ ] No `npm audit` high or critical findings.

## Data and logs

- [ ] No personal data in logs; IDs over names.
- [ ] Destructive operations (delete, drop, force-push) need an owner decision.

## Network

- [ ] Timeouts on every outbound call; retries with limits.
- [ ] Webhooks verify their signature or secret token.

If something here cannot be met, the change needs a security exception: the Lead sends it to the owner as a decision card.
