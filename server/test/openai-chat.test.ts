import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOpenAiChat } from "../src/infrastructure/ai/openai-chat";
import { chatOrganizer, chatTranslator } from "../src/infrastructure/ai/chat";
import { FAKE_OPENAI_BUSY_KEY, FAKE_OPENAI_KEY, startFakeOpenAi } from "../../web/e2e/fake-openai";

let fake: Awaited<ReturnType<typeof startFakeOpenAi>>;
beforeAll(async () => { fake = await startFakeOpenAi(); });
afterAll(() => fake.close());

const config = (apiKey = FAKE_OPENAI_KEY) => ({ provider: "openai" as const, apiKey, model: "gpt-6.1-sol", effort: "high" });
const never = () => new AbortController().signal;
describe("OpenAI through the Responses API", () => {
  it("translates with the rules, the model and the effort chosen", async () => {
    const t = chatTranslator(createOpenAiChat({ baseURL: fake.url, retryMs: [1, 1] }));
    expect(t.provider).toBe("openai");
    expect(await t.translate({ kind: "body", text: "# Hello\n\n- ⟦0⟧ world", articleTitle: "T" }, config(), never())).toBe("# 譯：Hello\n\n- 譯：⟦0⟧ world");
    const req = fake.requests.at(-1);
    expect(req).toMatchObject({ model: "gpt-6.1-sol", reasoning: { effort: "high" }, stream: true, store: false });
    expect(req.instructions).toContain("Traditional Chinese");
    expect(req.tools).toBeUndefined();
  });

  it("says a part was cut off, so it is translated in halves", async () => {
    const t = chatTranslator(createOpenAiChat({ baseURL: fake.url, retryMs: [1, 1] }));
    await expect(t.translate({ kind: "body", text: "寫太長", articleTitle: "T" }, config(), never())).rejects.toMatchObject({ reason: "cut_off" });
  });

  it("tidies a transcript", async () => {
    const o = chatOrganizer(createOpenAiChat({ baseURL: fake.url, retryMs: [1, 1] }));
    expect(await o.organize({ title: "E", notes: "" }, "[0.0] a\n[5.0] b", config(), never())).toBe("[0.0] a\n\n[5.0] b");
  });

  it("sends the turns before", async () => {
    const chat = createOpenAiChat({ baseURL: fake.url, retryMs: [1, 1] });
    await chat.chat({
      ...config(), system: "s", maxTokens: 100,
      messages: [{ role: "user", text: "前面" }, { role: "assistant", text: "嗯" }, { role: "user", text: "現在" }],
    }, never());
    const req = fake.requests.at(-1);
    expect(req.input).toEqual([{ role: "user", content: "前面" }, { role: "assistant", content: "嗯" }, { role: "user", content: "現在" }]);
  });

  it("tells a bad key and a used-up quota apart, and checks a key", async () => {
    const t = chatTranslator(createOpenAiChat({ baseURL: fake.url, retryMs: [1, 1] }));
    const part = { kind: "title" as const, text: "x", articleTitle: "x" };
    await expect(t.translate(part, config("sk-proj-wrong-0000"), never())).rejects.toMatchObject({ reason: "invalid_key" });
    await expect(t.translate(part, config(FAKE_OPENAI_BUSY_KEY), never())).rejects.toMatchObject({ reason: "rate_limited" });
    await expect(t.check(config())).resolves.toBeUndefined();
    await expect(t.check(config("sk-proj-wrong-0000"))).rejects.toMatchObject({ reason: "invalid_key" });
  });

  it("says why an answer failed, in OpenAI's own words", async () => {
    const chat = createOpenAiChat({ baseURL: fake.url, retryMs: [1, 1] });
    await expect(chat.chat({ ...config(), system: "s", maxTokens: 100, messages: [{ role: "user", text: "出錯" }] }, never()))
      .rejects.toMatchObject({ reason: "error", detail: "server_error：The server had an error while processing your request." });
  });

  it("stops when asked", async () => {
    const t = chatTranslator(createOpenAiChat({ baseURL: fake.url, retryMs: [1, 1] }));
    const c = new AbortController();
    c.abort(new Error("stopped"));
    await expect(t.translate({ kind: "title", text: "x", articleTitle: "x" }, config(), c.signal)).rejects.toThrow("stopped");
  });
});
