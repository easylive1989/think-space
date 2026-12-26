import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentJob } from "@think/shared";
import { usageLine } from "../src/ask/usage";

const job = (more: Partial<AgentJob>): AgentJob => ({
  id: "j", threadId: "t", createdAt: 1, text: "", files: 0, status: "done", reply: "", steps: [], changes: [], model: "claude-sonnet-5-5", ...more,
});
const tokens = { input: 12345, cached: 4000, output: 678 };
afterEach(() => { localStorage.removeItem("think.locale"); vi.resetModules(); });

// docs/adr/0112-ask-shows-usage.md
describe("what an answer used, under it", () => {
  it("says the model, how long and the tokens", () => {
    expect(usageLine(job({ used: { ms: 12_400, asks: 2, tokens } }))).toBe("Claude Sonnet 5.5 · 12 秒 · 輸入 12,345（快取 4,000）、輸出 678 token");
    expect(usageLine(job({ used: { ms: 125_000, asks: 2, tokens: { ...tokens, cached: 0 } } }))).toBe("Claude Sonnet 5.5 · 2 分 5 秒 · 輸入 12,345、輸出 678 token");
    expect(usageLine(job({ used: { ms: 300, asks: 1 } }))).toBe("Claude Sonnet 5.5 · 不到 1 秒");
  });

  it("says at least so many when it was stopped or failed: the answer under way is not counted", () => {
    for (const status of ["stopped", "failed"] as const) {
      expect(usageLine(job({ status, used: { ms: 3000, asks: 2, tokens: { ...tokens, cached: 0 } } }))).toBe("Claude Sonnet 5.5 · 3 秒 · 至少輸入 12,345、輸出 678 token");
    }
  });

  it("says nothing for one not known: running, from before, proposed from outside the site", () => {
    expect(usageLine(job({ status: "running" }))).toBeNull();
    expect(usageLine(job({}))).toBeNull();
    expect(usageLine(job({ source: "Claude", model: undefined }))).toBeNull();
  });

  it("in English", async () => {
    // the messages are picked as the module loads
    vi.resetModules();
    localStorage.setItem("think.locale", "en");
    const en = await import("../src/ask/usage");
    expect(en.usageLine(job({ used: { ms: 125_000, asks: 2, tokens } }))).toBe("Claude Sonnet 5.5 · 2 min 5 s · 12,345 tokens in (4,000 cached), 678 out");
    expect(en.usageLine(job({ status: "stopped", used: { ms: 300, asks: 2, tokens } }))).toBe("Claude Sonnet 5.5 · under 1 s · at least 12,345 tokens in (4,000 cached), 678 out");
  });
});
