import { describe, expect, it } from "vitest";
import type { ChatRequest } from "../models/gateway.js";
import { askHost, shortenReport } from "./digest.js";

const long = `#7: Pull request ready: https://x/pull/8 Cost: $1.20\n\n${"Lead's final words. ".repeat(50)}`;

describe("shortenReport", () => {
  it("summarises a long body through the summaries capability and keeps the headline", async () => {
    const calls: Omit<ChatRequest, "model">[] = [];
    const r = await shortenReport(long, async (c) => (calls.push(c), { text: " Done; tests pass. \n" }));
    expect(r).toBe("#7: Pull request ready: https://x/pull/8 Cost: $1.20\n\nDone; tests pass.");
    expect(calls[0]?.tags).toEqual({ capability: "summaries", task: "job-log-summary" });
  });

  it("leaves short reports alone and sends the original when no model answers", async () => {
    const never = async (): Promise<{ text: string }> => {
      throw new Error("No OpenRouter key");
    };
    expect(await shortenReport("#7: Failed.\n\nshort", never)).toBe("#7: Failed.\n\nshort");
    expect(await shortenReport(long, never)).toBe(long);
    expect(await shortenReport(long, async () => ({ text: "  " }))).toBe(long);
  });

  it("sends the report as it is when the project's agent cannot answer single questions", async () => {
    expect(await shortenReport(long, askHost("opencode"))).toBe(long);
  });
});
