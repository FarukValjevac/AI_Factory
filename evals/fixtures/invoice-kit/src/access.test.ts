import { describe, expect, it } from "vitest";
import { canRead } from "./access.js";
import { invoice } from "./fixtures.js";

describe("canRead", () => {
  it("allows the same organization only", () => {
    expect(canRead({ id: "u", orgId: "org-a", role: "member" }, invoice())).toBe(true);
    expect(canRead({ id: "u", orgId: "org-b", role: "admin" }, invoice())).toBe(false);
  });
});
