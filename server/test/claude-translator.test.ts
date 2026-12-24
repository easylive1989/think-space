import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClaudeTranslator } from "../src/infrastructure/ai/claude-translator";
import { FAKE_CLAUDE_BUSY_KEY, FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";

let fake: Awaited<ReturnType<typeof startFakeClaude>>;
beforeAll(async () => { fake = await startFakeClaude(); });
afterAll(() => fake.close());

const settings = (apiKey: string, model: "claude-sonnet-5-5" | "claude-haiku-5-5" = "claude-sonnet-5-5") => ({ provider: "anthropic" as const, apiKey, model, effort: "high" as const });

describe("translating with Claude", () => {
  it("checks a key against the model", async () => {
    const t = createClaudeTranslator({ baseURL: fake.url });
    await expect(t.check(settings(FAKE_CLAUDE_KEY))).resolves.toBeUndefined();
    await expect(t.check(settings("sk-ant-wrong-key-999"))).rejects.toMatchObject({ reason: "invalid_key" });
  });

  it("streams a part with adaptive thinking, the effort chosen and Claude's own fallback on a refusal", async () => {
    const t = createClaudeTranslator({ baseURL: fake.url });
    const out = await t.translate({ kind: "body", text: "Hello ⟦0⟧.\n\nBye.", articleTitle: "Greetings" }, settings(FAKE_CLAUDE_KEY), new AbortController().signal);
    expect(out).toBe("譯：Hello ⟦0⟧.\n\n譯：Bye.");
    const req = fake.requests.at(-1);
    expect(req).toMatchObject({
      model: "claude-sonnet-5-5", stream: true, thinking: { type: "adaptive" }, output_config: { effort: "high" }, fallbacks: "default",
    });
    expect(req.system).toContain("台灣");
    expect(req.messages[0].content).toContain("Greetings");
    await t.translate({ kind: "title", text: "Hi", articleTitle: "Hi" }, settings(FAKE_CLAUDE_KEY, "claude-haiku-5-5"), new AbortController().signal);
    expect(fake.requests.at(-1)).not.toHaveProperty("fallbacks");
  });

  it("tells a bad key and a used-up quota apart, never naming the key", async () => {
    const t = createClaudeTranslator({ baseURL: fake.url });
    const part = { kind: "body" as const, text: "x", articleTitle: "x" };
    const bad = await t.translate(part, settings("sk-ant-wrong-key-999"), new AbortController().signal).catch((e) => e);
    expect(bad).toMatchObject({ reason: "invalid_key" });
    expect(String(bad.message)).not.toContain("wrong");
    const busy = createClaudeTranslator({ baseURL: fake.url });
    // the SDK tries a 429 again twice before giving up
    await expect(busy.translate(part, settings(FAKE_CLAUDE_BUSY_KEY), new AbortController().signal)).rejects.toMatchObject({ reason: "rate_limited" });
  }, 20_000);
});
