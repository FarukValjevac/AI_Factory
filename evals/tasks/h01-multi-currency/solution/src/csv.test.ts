import { describe, expect, it } from "vitest";
import { toCsv } from "./csv.js";
import { invoice } from "./fixtures.js";

describe("toCsv", () => {
  it("writes header and rows", () => {
    expect(toCsv([invoice()])).toBe("date,number,amount,currency,status\n2026-12-01,2026-001,238.00,EUR,open\n");
  });
});
