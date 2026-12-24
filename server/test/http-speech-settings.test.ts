import { describe, it, expect, vi } from "vitest";
import { makeApp, login, json } from "./helpers";
import { FakeSpeech } from "./fakes/fake-speech";

const send = (app: ReturnType<typeof makeApp>["app"], method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(path, body === undefined ? { method, headers: cookie ? { cookie } : {} } : { method, ...json(body, cookie) });
const KEY = "gsk_good_0000000001";
const OPENAI = "sk-proj-good-1234";
/** a request that brings keys in its headers, as the owner's browser does */
const sendWith = (app: ReturnType<typeof makeApp>["app"], path: string, keys: Record<string, string>, cookie: string) =>
  app.request(path, { method: "POST", headers: { cookie, ...keys } });

describe("speech to text settings API", () => {
  it("answers visitors with the same 401", async () => {
    const speech = new FakeSpeech();
    const { app, services } = makeApp({ speech });
    const bodies = new Set<string>();
    for (const [method, path, body] of [
      ["GET", "/api/settings/groq"], ["PUT", "/api/settings/groq", { model: "whisper-large-v3-turbo" }],
      ["POST", "/api/settings/groq/check", { apiKey: KEY }], ["DELETE", "/api/settings/groq/key"],
    ] as [string, string, unknown?][]) {
      const res = await send(app, method, path, body);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(services.speechSettings.view()).toEqual({ model: "whisper-large-v3" });
    expect(speech.checked).toEqual([]);
  });

  it("keeps the model alone: a Groq key is only tried, for the browser to keep", async () => {
    const speech = new FakeSpeech();
    const { app, db } = makeApp({ speech });
    const cookie = await login(app);
    expect(await (await send(app, "GET", "/api/settings/groq", undefined, cookie)).json()).toEqual({ model: "whisper-large-v3" });
    const bad = await send(app, "POST", "/api/settings/groq/check", { apiKey: "gsk_bad_000000000" }, cookie);
    expect([bad.status, await bad.json()]).toEqual([400, { error: "invalid_key" }]);
    const ok = await send(app, "POST", "/api/settings/groq/check", { apiKey: KEY }, cookie);
    expect([ok.status, await ok.json()]).toEqual([200, { ok: true }]);
    expect(await (await send(app, "PUT", "/api/settings/groq", { model: "whisper-large-v3-turbo" }, cookie)).json()).toEqual({ model: "whisper-large-v3-turbo" });
    // a key sent with the model, as the page before 2026-11-18 did, is not kept
    expect(await (await send(app, "PUT", "/api/settings/groq", { apiKey: KEY, model: "whisper-large-v3" }, cookie)).json()).toEqual({ model: "whisper-large-v3" });
    for (const body of [{ model: "whisper-2" }, {}]) {
      expect((await send(app, "PUT", "/api/settings/groq", body, cookie)).status).toBe(400);
    }
    for (const body of [{ apiKey: "short" }, {}, { apiKey: "k".repeat(501) }]) {
      expect((await send(app, "POST", "/api/settings/groq/check", body, cookie)).status).toBe(400);
    }
    // the old ways to keep and drop a key are gone
    expect((await send(app, "DELETE", "/api/settings/groq/key", undefined, cookie)).status).toBe(404);
    expect(JSON.stringify(db.prepare("SELECT * FROM meta").all())).not.toContain("gsk_");
  });

  it("answers invalid_key whatever went wrong while trying, and logs nothing of the key", async () => {
    const speech = new FakeSpeech();
    const secret = "gsk_secret_000000009";
    speech.check = async (s) => { throw new Error(`upstream 500 while trying ${s.apiKey}`); };
    const { app } = makeApp({ speech });
    const cookie = await login(app);
    const logged: string[] = [];
    const spies = (["error", "warn", "log", "info"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logged.push(a.map(String).join(" ")); }));
    try {
      const res = await send(app, "POST", "/api/settings/groq/check", { apiKey: secret }, cookie);
      const text = await res.text();
      expect([res.status, text]).toEqual([400, JSON.stringify({ error: "invalid_key" })]);
    } finally {
      for (const s of spies) s.mockRestore();
    }
    expect(logged.join("\n")).not.toContain(secret);
  });

  it("can choose OpenAI's whisper-1, sent with the OpenAI key the request brings; a Groq key is tried with Groq meanwhile", async () => {
    const speech = new FakeSpeech();
    const { app, db, services } = makeApp({ speech });
    const cookie = await login(app);
    expect(await (await send(app, "PUT", "/api/settings/groq", { model: "whisper-1" }, cookie)).json()).toEqual({ model: "whisper-1" });
    await send(app, "POST", "/api/settings/groq/check", { apiKey: KEY }, cookie);
    expect(speech.checked).toEqual([{ apiKey: KEY, model: "whisper-large-v3" }]);
    const ep = services.reading.createArticle({ title: "Ep", body: "notes" });
    db.prepare("UPDATE articles SET audio_url = 'https://cdn.example/ep.mp3' WHERE id = ?").run(ep.id);
    // Groq's key is no use to whisper-1
    const noKey = await sendWith(app, `/api/articles/${ep.id}/transcribe`, { "X-Think-Key-Groq": KEY }, cookie);
    expect([noKey.status, await noKey.json()]).toEqual([409, { error: "no_openai_key" }]);
    const started = await sendWith(app, `/api/articles/${ep.id}/transcribe`, { "X-Think-Key-OpenAI": OPENAI }, cookie);
    expect(started.status).toBe(202);
    await services.transcriptions.settled(ep.id);
    const view = await (await send(app, "GET", "/api/settings/groq", undefined, cookie)).text();
    expect(JSON.parse(view)).toEqual({ model: "whisper-1" });
  });
});

describe("transcription API", () => {
  const AUDIO = "https://cdn.example/ep.mp3";
  it("answers visitors with the same 401 everywhere, whatever exists", async () => {
    const speech = new FakeSpeech();
    const { app, services, db } = makeApp({ speech });
    const a = services.reading.createArticle({ title: "秘密", body: "x" });
    db.prepare("UPDATE articles SET audio_url = ? WHERE id = ?").run(AUDIO, a.id);
    const bodies = new Set<string>();
    for (const [method, path] of [
      ["POST", `/api/articles/${a.id}/transcribe`], ["POST", "/api/articles/nope/transcribe"],
      ["GET", `/api/articles/${a.id}/transcription`], ["GET", "/api/articles/nope/transcription"],
      ["POST", `/api/articles/${a.id}/transcribe/cancel`],
    ]) {
      const res = await send(app, method!, path!);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(speech.calls).toEqual([]);
  });

  it("starts, reports and refuses as the owner asks", async () => {
    const speech = new FakeSpeech();
    const { app, services, db } = makeApp({ speech });
    const cookie = await login(app);
    const a = services.reading.createArticle({ title: "Ep", body: "notes" });
    const note = services.reading.createArticle({ title: "筆記", body: "x" });
    db.prepare("UPDATE articles SET audio_url = ? WHERE id = ?").run(AUDIO, a.id);
    expect(await (await send(app, "GET", `/api/articles/${a.id}/transcription`, undefined, cookie)).json()).toEqual({ state: "idle" });
    const noKey = await send(app, "POST", `/api/articles/${a.id}/transcribe`, undefined, cookie);
    expect([noKey.status, await noKey.json()]).toEqual([409, { error: "no_groq_key" }]);
    const withKey = (id: string) => sendWith(app, `/api/articles/${id}/transcribe`, { "X-Think-Key-Groq": ` ${KEY} ` }, cookie);
    const tooLong = await sendWith(app, `/api/articles/${a.id}/transcribe`, { "X-Think-Key-Groq": "g".repeat(513) }, cookie);
    expect([tooLong.status, await tooLong.json()]).toEqual([400, { error: "invalid_body" }]);
    const noAudio = await withKey(note.id);
    expect([noAudio.status, await noAudio.json()]).toEqual([409, { error: "no_audio" }]);
    expect((await withKey("nope")).status).toBe(404);
    expect((await send(app, "GET", "/api/articles/nope/transcription", undefined, cookie)).status).toBe(404);
    const started = await withKey(a.id);
    expect(started.status).toBe(202);
    expect(await started.json()).toEqual({ state: "queued" });
    await services.transcriptions.settled(a.id);
    // this app downloads no audio
    expect(await (await send(app, "GET", `/api/articles/${a.id}/transcription`, undefined, cookie)).json())
      .toMatchObject({ state: "failed", reason: "audio_unavailable" });
    expect(await (await send(app, "POST", `/api/articles/${a.id}/transcribe/cancel`, undefined, cookie)).json()).toMatchObject({ state: "failed" });
  });
});
