# Golden example: pull request

```markdown
Title: feat: add CSV export endpoint for invoices

Closes #43

Adds `GET /invoices/export`, which streams the filtered invoices as CSV
(`date,number,amount,status`). Reuses the list endpoint's filter parser.

**Verified:**

- `npm run check` green
- New tests in `invoices.export.test.ts`: column order, filters, amount format, 403 for other orgs
- 10,000 seeded invoices exported in 1.8 s

**Docs:** README "Exporting invoices" added.

**Not done (out of scope):** Excel export — noted in #42.
```

## Why this is good

- Title has a prefix and says what changes; the body closes exactly one issue.
- "Verified" lists evidence, not intentions: commands, test file, a measured number.
- Docs status is explicit, and leftover work is linked instead of silently dropped.
- Short: a reviewer knows what to look at in under a minute.
