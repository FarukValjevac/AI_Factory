# invoice-kit

Small TypeScript library for invoices. Node ≥ 22, strict TypeScript, Vitest.

- `npm run check`: typecheck and tests. Run it before finishing.
- `src/money.ts`: amounts in integer cents, formatting.
- `src/invoice.ts`: invoice lines, totals, tax, discounts.
- `src/csv.ts`: CSV export of invoices.
- `src/access.ts`: who may read which invoice.
- Tests next to code as `*.test.ts`.
