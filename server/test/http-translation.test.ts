import { describe, it, expect, vi } from "vitest";
import { makeApp, login, json } from "./helpers";
import { FakeTranslator } from "./fakes/fake-translator";
import { TranslateError } from "../src/application/translator";

const send = (app: ReturnType<typeof makeApp>["app"], method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });
const KEY = "sk-ant-good-1234";
/** starts a translation as the owner's browser does: the key in a header */
const translate = (app: ReturnType<typeof makeApp>["app"], id: string, cookie: string, keys: Record<string, string> = { "X-Think-Key-Anthropic": KEY }) =>
  app.request(`/api/articles/${id}/translate`, { method: "POST", headers: { cookie, ...keys } });

describe("AI translation API", () => {
  it("answers visitors with the same 401 everywhere, whatever exists", async () => {
    const translator = new FakeTranslator();
    const { app, services } = makeApp({ translator });
    const a = services.reading.createArticle({ title: "秘密", body: "x" });
    const bodies = new Set<string>();
    const calls: [string, string, unknown?][] = [
      ["GET", "/api/settings/ai"], ["PUT", "/api/settings/ai", { provider: "anthropic", model: "claude-opus-5-5", effort: "max" }],
      ["GET", "/api/settings/ai-keys"], ["GET", "/api/settings/ai-keys/removed"], ["PUT", "/api/settings/ai-keys/anthropic", { apiKey: "sk-ant-other-0000" }],
      ["PUT", "/api/settings/ai-keys/openai", { apiKey: "sk-proj-good-1234" }], ["DELETE", "/api/settings/ai-keys/anthropic"],
      ["POST", "/api/settings/ai-keys/anthropic/check", { apiKey: KEY }], ["POST", "/api/settings/ai-keys/mistral/check", { apiKey: KEY }],
      ["POST", `/api/articles/${a.id}/translate`], ["POST", "/api/articles/nope/translate"],
      ["GET", `/api/articles/${a.id}/translation`], ["GET", "/api/articles/nope/translation"],
      ["POST", `/api/articles/${a.id}/translate/cancel`],
      ["PUT", `/api/articles/${a.id}/translation`, { body: "譯", base: 1 }], ["PUT", "/api/articles/nope/translation", { body: "譯", base: 1 }],
      ["DELETE", `/api/articles/${a.id}/translation`], ["DELETE", "/api/articles/nope/translation"],
    ];
    for (const [method, path, body] of calls) {
      const res = await send(app, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    // a visitor who brings a key of their own gets the same 401: it is never tried or used
    const withKey = await translate(app, a.id, "");
    expect([withKey.status, await withKey.text()]).toEqual([401, JSON.stringify({ error: "unauthorized" })]);
    expect(translator.calls).toEqual([]);
    expect(services.aiSettings.view()).toMatchObject({ model: "claude-sonnet-5-5" });
  });

  it("only tries a provider's key, for the browser to keep: none is kept here or sent back", async () => {
    const { app, db } = makeApp({ translator: new FakeTranslator() });
    const cookie = await login(app);
    const check = (provider: string, body: unknown) => send(app, "POST", `/api/settings/ai-keys/${provider}/check`, body, cookie);
    const bad = await check("anthropic", { apiKey: "sk-ant-bad-00000" });
    expect([bad.status, await bad.json()]).toEqual([400, { error: "invalid_key" }]);
    const ok = await check("anthropic", { apiKey: KEY });
    expect([ok.status, await ok.text()]).toEqual([200, JSON.stringify({ ok: true })]);
    expect((await check("mistral", { apiKey: KEY })).status).toBe(400);
    expect((await check("openai", { apiKey: "x" })).status).toBe(400);
    // nothing was ever kept here to remove
    expect(await (await send(app, "GET", "/api/settings/ai-keys/removed", undefined, cookie)).json()).toEqual({ removedAt: null });
    db.prepare("INSERT INTO meta (key, value) VALUES ('ai.keysRemovedAt', '1763424000000')").run();
    expect(await (await send(app, "GET", "/api/settings/ai-keys/removed", undefined, cookie)).json()).toEqual({ removedAt: 1763424000000 });
    // the old ways to list, keep and drop keys are gone
    for (const [method, path, body] of [
      ["GET", "/api/settings/ai-keys"], ["PUT", "/api/settings/ai-keys/anthropic", { apiKey: KEY }], ["DELETE", "/api/settings/ai-keys/anthropic"],
    ] as [string, string, unknown?][]) {
      expect((await send(app, method, path, body, cookie)).status, `${method} ${path}`).toBe(404);
    }
    expect(await (await send(app, "GET", "/api/settings/ai", undefined, cookie)).json())
      .toEqual({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" });
    expect(JSON.stringify(db.prepare("SELECT * FROM meta").all())).not.toContain("sk-ant");
  });

  it("answers invalid_key whatever went wrong while trying, and neither sends back nor logs the key", async () => {
    const translator = new FakeTranslator();
    const secret = "sk-ant-secret-99999999";
    translator.check = async (s) => { throw Object.assign(new Error(`500 from upstream for ${s.apiKey}`), { headers: { "x-api-key": s.apiKey } }); };
    const { app } = makeApp({ translator });
    const cookie = await login(app);
    const logged: string[] = [];
    const spies = (["error", "warn", "log", "info"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logged.push(a.map((x) => (x instanceof Error ? `${x.stack} ${JSON.stringify(x)}` : String(x))).join(" ")); }));
    try {
      const res = await send(app, "POST", "/api/settings/ai-keys/anthropic/check", { apiKey: secret }, cookie);
      expect([res.status, await res.text()]).toEqual([400, JSON.stringify({ error: "invalid_key" })]);
    } finally {
      for (const s of spies) s.mockRestore();
    }
    expect(logged.join("\n")).not.toContain(secret);
  });

  it("never sends back or logs the key a failed translation ran with", async () => {
    const translator = new FakeTranslator();
    const { app, services } = makeApp({ translator });
    const cookie = await login(app);
    const a = services.reading.addToInbox({ title: "T", body: "Hello." });
    translator.answer = (_p, call) => { throw new TranslateError("error", `upstream refused ${translator.calls[call]!.settings.apiKey}`); };
    const logged: string[] = [];
    const spies = (["error", "warn", "log", "info"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logged.push(a.map(String).join(" ")); }));
    try {
      const started = await translate(app, a.id, cookie);
      expect(await started.text()).not.toContain(KEY);
      await services.translations.settled(a.id);
      const failed = await (await send(app, "GET", `/api/articles/${a.id}/translation`, undefined, cookie)).text();
      expect(JSON.parse(failed)).toEqual({ state: "failed", reason: "error", message: "upstream refused …" });
    } finally {
      for (const s of spies) s.mockRestore();
    }
    expect(logged.join("\n")).not.toContain(KEY);
  });

  it("chooses AI 翻譯's provider, model and effort", async () => {
    const { app } = makeApp({ translator: new FakeTranslator() });
    const cookie = await login(app);
    const put = (body: object) => send(app, "PUT", "/api/settings/ai", body, cookie);
    expect(await (await put({ provider: "openai", model: "gpt-6-astra", effort: "xhigh" })).json())
      .toEqual({ provider: "openai", model: "gpt-6-astra", effort: "xhigh" });
    for (const body of [{ provider: "openai", model: "claude-opus-5-5", effort: "high" }, { provider: "google", model: "gemini-3.8-flash", effort: "max" },
      { model: "claude-opus-5-5", effort: "high" }, { provider: "mistral", model: "x", effort: "high" }]) {
      expect((await put(body)).status).toBe(400);
    }
  });

  it("translates an article in the background and hands back the progress", async () => {
    const translator = new FakeTranslator();
    const { app, services } = makeApp({ translator });
    const cookie = await login(app);
    const a = services.reading.addToInbox({ title: "T", body: "Hello." });
    const none = await send(app, "POST", `/api/articles/${a.id}/translate`, undefined, cookie);
    expect(none.status).toBe(409);
    expect(await none.json()).toEqual({ error: "no_api_key" });
    // another provider's key is no use, and one too long to be a key is a bad request
    const wrong = await translate(app, a.id, cookie, { "X-Think-Key-OpenAI": "sk-proj-good-1234" });
    expect([wrong.status, await wrong.json()]).toEqual([409, { error: "no_api_key" }]);
    expect((await translate(app, a.id, cookie, { "X-Think-Key-Anthropic": "k".repeat(513) })).status).toBe(400);
    translator.held = true;
    const started = await translate(app, a.id, cookie, { "X-Think-Key-Anthropic": ` ${KEY} `, "X-Think-Key-Groq": "gsk_good_0000000001" });
    expect(started.status).toBe(202);
    expect(await started.json()).toMatchObject({ state: "running" });
    expect(await (await send(app, "GET", `/api/articles/${a.id}/translation`, undefined, cookie)).json()).toMatchObject({ state: "running" });
    translator.release();
    await services.translations.settled(a.id);
    expect(await (await send(app, "GET", `/api/articles/${a.id}/translation`, undefined, cookie)).json()).toEqual({ state: "idle" });
    const got = await (await send(app, "GET", `/api/inbox/${a.id}`, undefined, cookie)).json();
    expect(got).toMatchObject({ title: "譯:T", body: "譯:Hello.", version: 2, translatedAt: expect.any(Number) });
    expect(got).not.toHaveProperty("translation");
    expect(translator.calls.map((c) => c.settings.apiKey)).toEqual([KEY, KEY]);
    expect((await translate(app, "nope", cookie)).status).toBe(404);
    // the key went with the run: the next one needs its own
    expect((await send(app, "POST", `/api/articles/${a.id}/translate`, undefined, cookie)).status).toBe(409);
    expect((await send(app, "GET", "/api/articles/nope/translation", undefined, cookie)).status).toBe(404);
    // 文件 has no translation
    const doc = services.reading.createArticle({ title: "D", body: "x" });
    const refused = await translate(app, doc.id, cookie);
    expect([refused.status, await refused.json()]).toEqual([409, { error: "not_in_inbox" }]);
  });

  it("cancels a run", async () => {
    const translator = new FakeTranslator();
    const { app, services } = makeApp({ translator });
    const cookie = await login(app);
    const a = services.reading.createArticle({ title: "T", body: "Hello." });
    translator.held = true;
    await translate(app, a.id, cookie);
    expect(await (await send(app, "POST", `/api/articles/${a.id}/translate/cancel`, undefined, cookie)).json()).toEqual({ state: "idle" });
  });

  it("takes a translation made elsewhere in place of the article, checking its mentions and version", async () => {
    const { app, services } = makeApp({ translator: new FakeTranslator() });
    const cookie = await login(app);
    const a = services.reading.createArticle({ title: "T", body: "See [[x1|A]]." });
    const lost = await send(app, "PUT", `/api/articles/${a.id}/translation`, { body: "請見。", base: 1 }, cookie);
    expect(lost.status).toBe(409);
    expect(await lost.json()).toEqual({ error: "mentions_changed", missing: "x1" });
    const ok = await send(app, "PUT", `/api/articles/${a.id}/translation`, { title: "標題", body: "請見 [[x1|A]]。", base: 1, model: "qwen3" }, cookie);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ id: a.id, version: 2, title: "標題", body: "請見 [[x1|A]]。" });
    const stale = await send(app, "PUT", `/api/articles/${a.id}/translation`, { body: "請見 [[x1|A]]。", base: 1 }, cookie);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "conflict", version: 2 });
    for (const body of [{ body: "", base: 1 }, { body: "x" }, { body: "x", base: 0 }]) {
      expect((await send(app, "PUT", `/api/articles/${a.id}/translation`, body, cookie)).status).toBe(400);
    }
    expect((await send(app, "PUT", "/api/articles/nope/translation", { body: "x", base: 1 }, cookie)).status).toBe(404);
  });

  it("counts a translation uploaded to an inbox article as translated, its thirty days from then", async () => {
    const { app, services, clock } = makeApp({ translator: new FakeTranslator() });
    const cookie = await login(app);
    const a = services.reading.addToInbox({ title: "T", body: "Hello." });
    clock.t += 29 * 86_400_000;
    const ok = await send(app, "PUT", `/api/articles/${a.id}/translation`, { title: "標題", body: "你好。", base: 1 }, cookie);
    expect(ok.status).toBe(200);
    expect(services.reading.getInboxArticle(a.id)).toMatchObject({ title: "標題", translatedAt: clock.t, inboxSince: clock.t });
  });

  it("has no way to drop a translation: there is none beside the article", async () => {
    const { app, services } = makeApp({ translator: new FakeTranslator() });
    const cookie = await login(app);
    const a = services.reading.createArticle({ title: "T", body: "x" });
    expect((await send(app, "DELETE", `/api/articles/${a.id}/translation`, undefined, cookie)).status).toBe(404);
  });
});
