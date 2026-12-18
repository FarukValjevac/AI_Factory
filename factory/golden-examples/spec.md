# Golden example: spec

```markdown
# Spec: Export invoices as CSV

Source: #42

## Outcome

As an accountant, I want to export the invoices I am looking at as CSV, so that I can import them into my bookkeeping tool.

## Acceptance criteria

- [ ] `GET /invoices/export?status=paid` returns `text/csv` with columns `date,number,amount,status` in that order.
- [ ] The export applies the same filters as `GET /invoices`.
- [ ] Amounts use a dot as decimal separator and two decimals (`1234.50`).
- [ ] 10,000 invoices export in under 5 seconds on CI.
- [ ] Users only export their own organization's invoices (403 otherwise).

## Out of scope

- Excel format, scheduled exports.

## Assumptions

- Dates are ISO 8601 (`2026-12-18`). Owner decision card sent: #42 comment.
```

## Why this is good

- Every criterion can be checked by a test or a command: exact columns, format, a number for performance.
- It names the user and the reason, so trade-offs can be judged.
- Security is a criterion, not an afterthought (403 for other organizations).
- Out of scope stops gold-plating; assumptions are visible and sent to the owner.
