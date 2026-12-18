# Golden example: tests from acceptance criteria

```ts
describe("GET /invoices/export", () => {
  it("returns the columns in the agreed order", async () => {
    const res = await app.request("/invoices/export", { headers: asUser(alice) });
    expect(res.headers.get("content-type")).toBe("text/csv");
    expect((await res.text()).split("\n")[0]).toBe("date,number,amount,status");
  });

  it("applies the list filters", async () => {
    await seed([invoice({ status: "paid" }), invoice({ status: "open" })]);
    const rows = csvRows(await exportAs(alice, "?status=paid"));
    expect(rows.map((r) => r.status)).toEqual(["paid"]);
  });

  it("formats amounts with two decimals and a dot", async () => {
    await seed([invoice({ amountCents: 123450 })]);
    expect(csvRows(await exportAs(alice))[0]?.amount).toBe("1234.50");
  });

  it("refuses another organization's invoices", async () => {
    const res = await app.request("/invoices/export?org=other", { headers: asUser(alice) });
    expect(res.status).toBe(403);
  });
});
```

## Why this is good

- One test per acceptance criterion, named after the behaviour it proves.
- Each test would fail without the feature (no tautologies like asserting a mock was called).
- Arrange, act, assert, with helpers (`seed`, `asUser`, `csvRows`) that keep tests short.
- Covers the security criterion explicitly; runs offline and deterministically.
