job 118 · issue #118 "Add CSV export to the invoice list" · budget $4.00
12:01 lead: spec written, plan has 3 tasks (export button, CSV writer, tests)
12:07 implementer: task 1 done, button added to InvoiceList
12:15 implementer: task 2 done, src/export/csv.ts writes header + rows, escapes quotes
12:22 npm test: 84 passed, 2 failed
FAIL src/export/csv.test.ts > writes amounts with two decimals (expected "12.50", got "12.5")
FAIL src/export/csv.test.ts > keeps the customer's timezone (expected "2026-03-01", got "2026-02-28")
12:31 implementer: fixed decimals with toFixed(2); timezone still failing, dates are converted to UTC before formatting
12:40 npm test: 85 passed, 1 failed
12:41 reviewer: blocker, the date bug changes invoice dates for customers west of UTC
12:42 job stopped: paused for the owner (decision card: format dates in the customer's timezone or in UTC?)
cost $2.31 · 41 turns · cache read 88%
