import { describe, it, expect, beforeEach } from "vitest";
import { openDb } from "../../src/db/open";
import { createServices, type Services } from "../../src/services";
import { DomainError } from "../../src/domain/errors";
import { TranslateError } from "../../src/application/translator";
import { FakeTranslator } from "../fakes/fake-translator";

let t: number; let db: ReturnType<typeof openDb>; let services: Services; let translator: FakeTranslator;
const KEY = "sk-ant-good-1234";

beforeEach(async () => {
  t = 1000;
  let n = 0;
  db = openDb(":memory:");
  translator = new FakeTranslator();
  services = createServices(db, { now: () => t, newId: () => `a${++n}`, translators: [translator] });
});

/** the keys a request brings (the owner's browser keeps them; the server has none) */
const KEYS = { anthropic: KEY };
const withKey = async () => {
  services.aiSettings.update({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" });
};
/** the article as it is now: translations are of articles still in the inbox */
const held = (id: string) => services.reading.getInboxArticle(id);
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as DomainError).code; } return null; };

describe("AI keys", () => {
  it("are tried with the provider's default model, and nothing is kept", async () => {
    const openai = new FakeTranslator("openai");
    services = createServices(db, { now: () => t, newId: () => "x", translators: [translator, openai] });
    await expect(services.aiKeys.check("openai", "sk-proj-bad-0000")).rejects.toMatchObject({ code: "invalid_key" });
    await expect(services.aiKeys.check("openai", " sk-proj-good-1234 ")).resolves.toBeUndefined();
    expect(translator.calls).toEqual([]);
    // the server has no key after: not in the database, not for the next run
    expect(db.prepare("SELECT key FROM meta WHERE key LIKE '%apiKey%'").all()).toEqual([]);
    expect(JSON.stringify(db.prepare("SELECT * FROM meta").all())).not.toContain("good");
    services.aiSettings.update({ provider: "openai", model: "gpt-6.1-sol", effort: "medium" });
    expect(code(() => services.aiSettings.forRunning({}))).toBe("no_api_key");
  });

  it("refuse a key for a provider nothing on the server can ask (Gemini, taken out 2026-11-25)", async () => {
    await expect(services.aiKeys.check("google" as never, "AIza-good-1234")).rejects.toMatchObject({ code: "invalid_key" });
  });

  it("answer invalid_key whatever went wrong, never with the provider's own words", async () => {
    translator.check = async (s) => { throw new Error(`upstream said: bad key ${s.apiKey}`); };
    const err = await services.aiKeys.check("anthropic", "sk-ant-secret-9999").catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "invalid_key" });
    expect(String((err as Error).message) + String((err as Error).stack)).not.toContain("sk-ant-secret-9999");
  });

  it("are not read from the database, even where Claude's always was", async () => {
    db.prepare("INSERT INTO meta (key, value) VALUES ('ai.apiKey', ?)").run(KEY);
    expect(code(() => services.aiSettings.forRunning({}))).toBe("no_api_key");
    expect(services.aiSettings.forRunning(KEYS)).toEqual({ provider: "anthropic", apiKey: KEY, model: "claude-sonnet-5-5", effort: "medium" });
  });
});

describe("AI 翻譯's provider and model", () => {
  it("start with Claude Sonnet 5.5 and medium effort, before any key", () => {
    expect(services.aiSettings.view()).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" });
    expect(code(() => services.aiSettings.forRunning({}))).toBe("no_api_key");
  });

  it("take only a model and effort the provider has, and run with that provider's key alone", async () => {
    await withKey();
    expect(code(() => services.aiSettings.update({ provider: "anthropic", model: "gpt-6.1-sol", effort: "medium" }))).toBe("invalid_model");
    expect(code(() => services.aiSettings.update({ provider: "google" as never, model: "gemini-3.8-flash", effort: "high" }))).toBe("invalid_model");
    expect(services.aiSettings.update({ provider: "openai", model: "gpt-6.1-sol", effort: "high" }))
      .toEqual({ provider: "openai", model: "gpt-6.1-sol", effort: "high" });
    // another provider's key does not do
    expect(code(() => services.aiSettings.forRunning(KEYS))).toBe("no_api_key");
    // 白板 AI's choice is its own
    expect(services.agentSettings.view()).toMatchObject({ provider: "anthropic" });
    expect(services.agentSettings.forRunning(KEYS)).toMatchObject({ provider: "anthropic", apiKey: KEY });
  });

  it("fall back to Claude's default when Gemini was the one kept (Gemini was taken out 2026-11-25)", () => {
    db.prepare("INSERT INTO meta (key, value) VALUES ('ai.provider', 'google'), ('ai.model', 'gemini-4-argon'), ('ai.effort', 'low')").run();
    expect(services.aiSettings.view()).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "low" });
  });

  it("translate with the chosen provider's translator and key", async () => {
    const openai = new FakeTranslator("openai");
    services = createServices(db, { now: () => t, newId: () => `g${++t}`, translators: [translator, openai] });
    services.aiSettings.update({ provider: "openai", model: "gpt-6-astra", effort: "low" });
    const a = services.reading.addToInbox({ title: "T", body: "Hello" });
    // only the chosen provider's key is used, whatever else came
    services.translations.start(a.id, { ...KEYS, openai: "sk-proj-good-1234" });
    await services.translations.settled(a.id);
    expect(translator.calls).toEqual([]);
    expect(openai.calls[0]!.settings).toEqual({ provider: "openai", apiKey: "sk-proj-good-1234", model: "gpt-6-astra", effort: "low" });
    expect(held(a.id)).toMatchObject({ body: "譯:Hello" });
  });
});

describe("translating an article", () => {
  it("needs a key and an article", async () => {
    const a = services.reading.addToInbox({ title: "T", body: "Hello" });
    expect(code(() => services.translations.start(a.id, {}))).toBe("no_api_key");
    expect(code(() => services.translations.start(a.id, { openai: "sk-proj-good-1234" }))).toBe("no_api_key");
    expect(services.translations.progress(a.id)).toEqual({ state: "idle" });
    await withKey();
    expect(code(() => services.translations.start("nope", KEYS))).toBe("article_not_found");
  });

  it("translates the title and every part in the background, then puts the translation in place of the original", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "Thinking", body: "One [[x1|Chapter]] `code`.\n\nTwo." });
    expect(services.translations.start(a.id, KEYS)).toMatchObject({ state: "running", done: 0 });
    t = 2000;
    await services.translations.settled(a.id);
    expect(services.translations.progress(a.id)).toEqual({ state: "idle" });
    const got = held(a.id)!;
    expect(got).toMatchObject({ title: "譯:Thinking", body: "譯:One [[x1|Chapter]] `code`.\n\n譯:Two.", version: 2, updatedAt: 2000 });
    expect(got).not.toHaveProperty("translation");
    expect(db.prepare("SELECT COUNT(*) FROM article_translations").pluck().get()).toBe(0); // nothing kept beside it
    expect(translator.calls.map((c) => c.part.kind)).toEqual(["title", "body"]);
    expect(translator.calls[1]!.part.text).toBe("One ⟦0⟧ ⟦1⟧.\n\nTwo.");
    expect(translator.calls[1]!.settings).toEqual({ provider: "anthropic", apiKey: KEY, model: "claude-sonnet-5-5", effort: "medium" });
  });

  it("is found by search once kept in 文件, and the original no longer is", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "apple" });
    translator.answer = (p) => (p.kind === "title" ? "標題" : "蘋果");
    services.translations.start(a.id, KEYS);
    await services.translations.settled(a.id);
    expect(db.prepare("SELECT norm FROM search_docs WHERE element_id = ?").pluck().get(a.id)).toBeUndefined();
    services.reading.keepArticle(a.id, null);
    const doc = db.prepare("SELECT norm FROM search_docs WHERE element_id = ?").pluck().get(a.id) as string | undefined;
    expect(doc ?? "").toContain("苹果"); // normalized: one form of each character
    expect(doc).not.toContain("apple");
  });

  it("shows the parts done so far, in order, while it runs, a few at a time", async () => {
    await withKey();
    const paras = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} ${"x".repeat(5000)}`);
    const a = services.reading.addToInbox({ title: "T", body: paras.join("\n\n") });
    translator.held = true;
    services.translations.start(a.id, KEYS);
    expect(services.translations.start(a.id, KEYS)).toMatchObject({ state: "running" }); // the same run
    await new Promise((r) => setTimeout(r, 0));
    const running = services.translations.progress(a.id);
    expect(running).toMatchObject({ state: "running", done: 0, total: 13, body: "" });
    translator.release();
    await services.translations.settled(a.id);
    expect(translator.maxInFlight).toBeLessThanOrEqual(3);
    expect(held(a.id)!.body.split("\n\n").map((p) => p.slice(0, 15)))
      .toEqual(paras.map((p) => `譯:${p}`.slice(0, 15)));
  });

  it("asks again once when a placeholder comes back wrong, and fails after that, leaving the article as it was", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "See `x`." });
    let bad = 1;
    translator.answer = (p) => (p.kind === "title" ? "標" : bad-- > 0 ? "請見。" : "請見 ⟦0⟧。");
    services.translations.start(a.id, KEYS);
    await services.translations.settled(a.id);
    expect(held(a.id)!.body).toBe("請見 `x`。");

    translator.answer = (p) => (p.kind === "title" ? "標2" : "壞掉");
    services.translations.start(a.id, KEYS);
    await services.translations.settled(a.id);
    expect(services.translations.progress(a.id)).toMatchObject({ state: "failed", reason: "bad_result" });
    expect(held(a.id)).toMatchObject({ title: "標", body: "請見 `x`。", version: 2 });
  });

  it("asks again when the translation brings a link of its own, so the model cannot put one on the owner's page", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "See `x`." });
    let bad = 1;
    translator.answer = (p) => (p.kind === "title" ? "標" : bad-- > 0 ? "請見 ⟦0⟧。[點這裡](https://evil.example/)" : "請見 ⟦0⟧。");
    services.translations.start(a.id, KEYS);
    await services.translations.settled(a.id);
    expect(held(a.id)!.body).toBe("請見 `x`。");
  });

  it("reports a bad key and a used-up quota", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "x" });
    translator.answer = () => { throw new TranslateError("rate_limited", "x"); };
    services.translations.start(a.id, KEYS);
    await services.translations.settled(a.id);
    expect(services.translations.progress(a.id)).toMatchObject({ state: "failed", reason: "rate_limited" });
    translator.answer = () => { throw new TranslateError("invalid_key", "x"); };
    services.translations.start(a.id, KEYS);
    await services.translations.settled(a.id);
    expect(services.translations.progress(a.id)).toMatchObject({ state: "failed", reason: "invalid_key", message: expect.stringContaining("設定") });
  });

  it("stops translating the other parts as soon as one fails", async () => {
    await withKey();
    const paras = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} ${"x".repeat(5000)}`);
    const a = services.reading.addToInbox({ title: "T", body: paras.join("\n\n") });
    translator.answer = (p) => {
      if (p.text.startsWith("Paragraph 0")) throw new TranslateError("rate_limited", "x");
      return new Promise((r) => setTimeout(() => r(`譯:${p.text}`), 5));
    };
    services.translations.start(a.id, KEYS);
    await services.translations.settled(a.id);
    await new Promise((r) => setTimeout(r, 30));
    expect(services.translations.progress(a.id)).toMatchObject({ state: "failed", reason: "rate_limited" });
    expect(translator.calls.length).toBeLessThanOrEqual(4); // the title and the first three parts, no more
  });

  it("shows a failure for a while only, then the article as it was", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "x" });
    translator.answer = () => { throw new TranslateError("rate_limited", "x"); };
    services.translations.start(a.id, KEYS);
    await services.translations.settled(a.id);
    t += 9 * 60_000;
    expect(services.translations.progress(a.id)).toMatchObject({ state: "failed" });
    t += 2 * 60_000;
    expect(services.translations.progress(a.id)).toEqual({ state: "idle" });
  });

  it("saves nothing once replaced by an upload, even from a translator that does not stop", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "x" });
    let finish!: () => void;
    const gate = new Promise<void>((r) => { finish = r; });
    translator.answer = async (p) => { if (p.kind === "body") await gate; return `譯:${p.text}`; };
    services.translations.start(a.id, KEYS);
    await new Promise((r) => setTimeout(r, 0));
    services.translations.upload(a.id, { body: "上傳的", base: 1 });
    finish();
    await new Promise((r) => setTimeout(r, 10));
    expect(held(a.id)).toMatchObject({ title: "T", body: "上傳的", version: 2 });
    expect(services.translations.progress(a.id)).toEqual({ state: "idle" });
  });

  it("translates a part that ran out of room again in halves", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "First sentence here. Second sentence here." });
    translator.answer = (p) => {
      if (p.kind === "body" && p.text.includes("First") && p.text.includes("Second")) throw new TranslateError("cut_off", "x");
      return `譯:${p.text}`;
    };
    services.translations.start(a.id, KEYS);
    await services.translations.settled(a.id);
    expect(held(a.id)!.body).toBe("譯:First sentence here. 譯:Second sentence here.");
  });

  it("translates a part whose placeholders keep coming back wrong again in halves, down to a part that cannot be split", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "See `a` here. See `b` there.\n\nThen `c`." });
    translator.answer = (p) => {
      if (p.kind === "title") return "標";
      if ((p.text.match(/⟦/g) ?? []).length > 1) return p.text.replace(/⟦\d+⟧/, ""); // drops one of several
      return `譯:${p.text}`;
    };
    services.translations.start(a.id, KEYS);
    await services.translations.settled(a.id);
    expect(services.translations.progress(a.id)).toEqual({ state: "idle" });
    expect(held(a.id)!.body).toBe("譯:See `a` here. 譯:See `b` there.\n\n譯:Then `c`.");
  });

  it("fails when the article was edited while it ran, leaving the edit be", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "x" });
    translator.held = true;
    services.translations.start(a.id, KEYS);
    await new Promise((r) => setTimeout(r, 0)); // it has begun
    // changed meanwhile (an upload from the CLI, a transcript written)
    db.prepare("UPDATE articles SET body = 'changed', version = 2 WHERE id = ?").run(a.id);
    translator.release();
    await services.translations.settled(a.id);
    expect(held(a.id)).toMatchObject({ title: "T", body: "changed", version: 2 });
    expect(services.translations.progress(a.id)).toMatchObject({ state: "failed", reason: "edited", message: expect.stringContaining("改過") });
  });

  it("stops on cancel, saving nothing and reporting nothing", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "x" });
    translator.held = true;
    services.translations.start(a.id, KEYS);
    expect(services.translations.cancel(a.id)).toBe(true);
    expect(services.translations.cancel(a.id)).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(services.translations.progress(a.id)).toEqual({ state: "idle" });
    expect(held(a.id)).toMatchObject({ body: "x", version: 1 });
  });

  it("saves nothing for an article deleted while it ran", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "x" });
    translator.held = true;
    services.translations.start(a.id, KEYS);
    db.prepare("DELETE FROM articles WHERE id = ?").run(a.id);
    translator.release();
    await services.translations.settled(a.id);
    expect(held(a.id)).toBeUndefined();
    expect(services.translations.progress(a.id)).toEqual({ state: "idle" });
  });

  it("fails, leaving the article be, when the translation is too long for an article", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "x" });
    translator.answer = (p) => (p.kind === "title" ? "標" : "字".repeat(1_500_000));
    services.translations.start(a.id, KEYS);
    await services.translations.settled(a.id);
    expect(services.translations.progress(a.id)).toMatchObject({ state: "failed", message: expect.stringContaining("太長") });
    expect(held(a.id)).toMatchObject({ title: "T", body: "x", version: 1 });
  });
});

describe("translating in the inbox", () => {
  it("translates only an article still in the inbox: 文件 has no translation", async () => {
    await withKey();
    const doc = services.reading.createArticle({ title: "T", body: "x" });
    expect(code(() => services.translations.start(doc.id, KEYS))).toBe("not_in_inbox");
    // a translation made elsewhere is still taken, by either
    expect(services.translations.upload(doc.id, { body: "譯", base: 1 })).toMatchObject({ ok: true });
  });

  it("gives it thirty days again from when it was translated, its feed entry with it", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "x" });
    db.prepare("INSERT INTO feeds (id, url, title, created_at, updated_at) VALUES ('f1', 'https://f.example/rss', 'F', 1, 1)").run();
    db.prepare(`INSERT INTO feed_items (id, feed_id, guid, url, title, summary, fetched_at, seen_at, article_id)
      VALUES ('i1', 'f1', 'g1', 'https://f.example/1', 'T', '', 1000, 1000, ?)`).run(a.id);
    t = 5000;
    services.translations.start(a.id, KEYS);
    await services.translations.settled(a.id);
    expect(held(a.id)).toMatchObject({ title: "譯:T", inboxSince: 5000, translatedAt: 5000 });
    expect(db.prepare("SELECT fetched_at FROM feed_items WHERE id = 'i1'").pluck().get()).toBe(5000);
  });

  it("writes into 文件 an article kept meanwhile, leaving it there", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "x" });
    translator.held = true;
    services.translations.start(a.id, KEYS);
    await new Promise((r) => setTimeout(r, 0));
    services.reading.keepArticle(a.id, null);
    translator.release();
    await services.translations.settled(a.id);
    expect(services.reading.getArticle(a.id)).toMatchObject({ title: "譯:T", version: 2 });
    expect(services.reading.getArticle(a.id)).not.toHaveProperty("inboxSince");
  });

  it("translates two at once; the others wait their turn, in order", async () => {
    await withKey();
    const [a, b, c] = ["A", "B", "C"].map((title) => services.reading.addToInbox({ title, body: title.toLowerCase() }));
    translator.held = true;
    services.translations.start(a!.id, KEYS);
    services.translations.start(b!.id, KEYS);
    expect(services.translations.start(c!.id, KEYS)).toEqual({ state: "queued" });
    await new Promise((r) => setTimeout(r, 0));
    expect(services.translations.progress(a!.id)).toMatchObject({ state: "running" });
    expect(services.translations.progress(c!.id)).toEqual({ state: "queued" });
    services.translations.cancel(a!.id);
    translator.release();
    await services.translations.settled(b!.id);
    await services.translations.settled(c!.id);
    expect(held(c!.id)).toMatchObject({ title: "譯:C" });
    expect(held(a!.id)).toMatchObject({ title: "A" });
  });
});

describe("the key a translation runs with", () => {
  it("is the request's, for that run alone: the next one brings its own", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "x" });
    services.translations.start(a.id, KEYS);
    await services.translations.settled(a.id);
    expect(translator.calls.every((c) => c.settings.apiKey === KEY)).toBe(true);
    // nothing kept it: not the service, not the database
    expect(code(() => services.translations.start(a.id, {}))).toBe("no_api_key");
    expect(JSON.stringify(db.prepare("SELECT * FROM meta").all())).not.toContain(KEY);
    services.translations.start(a.id, { anthropic: "sk-ant-good-other" });
    await services.translations.settled(a.id);
    expect(translator.calls.at(-1)!.settings.apiKey).toBe("sk-ant-good-other");
  });

  it("never shows in a failure, nor does any other key the request brought", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "x" });
    const keys = { anthropic: KEY, groq: "gsk_good_0000000001" };
    translator.answer = () => { throw new TranslateError("error", `401 from upstream: key ${KEY} (and ${keys.groq}) was refused`); };
    services.translations.start(a.id, keys);
    await services.translations.settled(a.id);
    const failed = services.translations.progress(a.id);
    expect(failed).toEqual({ state: "failed", reason: "error", message: "401 from upstream: key … (and …) was refused" });
  });

  it("goes with every run when the account is disabled", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "A", body: "x" });
    const b = services.reading.addToInbox({ title: "B", body: "y" });
    translator.held = true;
    services.translations.start(a.id, KEYS);
    services.translations.start(b.id, KEYS);
    services.translations.cancelAll();
    await new Promise((r) => setTimeout(r, 0));
    expect([services.translations.progress(a.id), services.translations.progress(b.id)]).toEqual([{ state: "idle" }, { state: "idle" }]);
    expect(held(a.id)).toMatchObject({ body: "x", version: 1 });
  });
});

describe("uploading a translation made elsewhere", () => {
  it("puts it in place of the original as an edit, keeping the title unless given one", () => {
    const a = services.reading.createArticle({ title: "T", body: "See [[x1|A]]." });
    t = 2000;
    const got = services.translations.upload(a.id, { body: "請見 [[x1|A]]。", base: 1 });
    expect(got).toEqual({ ok: true, article: expect.objectContaining({ title: "T", body: "請見 [[x1|A]]。", version: 2, updatedAt: 2000 }) });
    expect(services.translations.upload(a.id, { title: "標題", body: "請見 [[x1|A]]。", base: 2 }))
      .toMatchObject({ ok: true, article: { title: "標題", version: 3 } });
  });

  it("is a conflict, writing nothing, when made from an older version", () => {
    const a = services.reading.createArticle({ title: "T", body: "x" });
    services.reading.updateArticle(a.id, { base: 1, body: "y" });
    expect(services.translations.upload(a.id, { body: "譯", base: 1 })).toEqual({ ok: false, conflict: { version: 2 } });
    expect(services.reading.getArticle(a.id)).toMatchObject({ body: "y", version: 2 });
  });

  it("refuses one that lost a mention, unless forced", () => {
    const a = services.reading.createArticle({ title: "T", body: "See [[x1|A]] and [[x2|B]]." });
    try {
      services.translations.upload(a.id, { body: "請見 [[x1|A]]。", base: 1 });
      expect.fail("should refuse");
    } catch (e) {
      expect(e).toMatchObject({ code: "mentions_changed", elementId: "x2" });
    }
    expect(services.translations.upload(a.id, { body: "請見。", base: 1, force: true })).toMatchObject({ ok: true, article: { body: "請見。" } });
  });

  it("replaces a run in progress", async () => {
    await withKey();
    const a = services.reading.addToInbox({ title: "T", body: "x" });
    translator.held = true;
    services.translations.start(a.id, KEYS);
    services.translations.upload(a.id, { body: "上傳的", base: 1 });
    translator.release();
    await new Promise((r) => setTimeout(r, 0));
    expect(services.translations.progress(a.id)).toEqual({ state: "idle" });
    expect(services.reading.getInboxArticle(a.id)).toMatchObject({ body: "上傳的", version: 2 });
  });

  it("needs the article, and one that fits", () => {
    expect(code(() => services.translations.upload("nope", { body: "x", base: 1 }))).toBe("article_not_found");
    const a = services.reading.createArticle({ title: "T", body: "x" });
    expect(code(() => services.translations.upload(a.id, { body: "字".repeat(1_500_000), base: 1 }))).toBe("too_long");
  });
});
