import { describe, it, expect, vi, afterEach } from "vitest";

const vault = vi.hoisted(() => ({ keys: {} as Record<string, string>, asked: 0 }));
vi.mock("../src/settings/browser-keys", () => ({
  browserKeys: async () => { vault.asked++; return vault.keys; },
}));

import { api } from "../src/api/client";

const ALL = { anthropic: "sk-ant-aaaaaaaaaaaa", openai: "sk-proj-bbbbbbbbbbbb", groq: "gsk_dddddddddddd" };
interface Call { url: string; method: string; headers: Record<string, string> }

/** the server as the client sees it: which provider and model each feature uses, and every call it got */
function server(o: { ai?: string; agent?: string; speech?: string; image?: string | null } = {}): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? "GET", headers: { ...(init.headers as Record<string, string> | undefined) } });
    const body = url === "/api/settings/ai" ? { provider: o.ai ?? "anthropic", model: "m", effort: "medium" }
      : url === "/api/settings/agent" ? { provider: o.agent ?? "anthropic", model: "m", effort: "medium" }
      : url === "/api/settings/groq" ? { model: o.speech ?? "whisper-large-v3" }
      : url === "/api/settings/image" ? { model: o.image ?? null }
      : { state: "running" };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
  return calls;
}
const keysSent = (c: Call) => Object.fromEntries(Object.entries(c.headers).filter(([k]) => k.toLowerCase().startsWith("x-think-key-")));

afterEach(() => { vi.unstubAllGlobals(); vault.keys = {}; vault.asked = 0; });

describe("the AI keys the client sends", () => {
  it("go with a translation: only the key of the provider AI 翻譯 uses", async () => {
    vault.keys = ALL;
    const calls = server({ ai: "openai" });
    await api.translateArticle("a1");
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toBe("/api/articles/a1/translate");
    expect(keysSent(post)).toEqual({ "X-Think-Key-OpenAI": ALL.openai });
  });

  it("go with a message to AI 生成 on a whiteboard: only the key of its provider, beside the JSON", async () => {
    vault.keys = ALL;
    const calls = server({ agent: "openai", ai: "anthropic" });
    await api.startAgent("space", "s1", { text: "hi", files: [], selected: [], view: { x: 0, y: 0, width: 1, height: 1 } });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toBe("/api/spaces/s1/ai");
    expect(keysSent(post)).toEqual({ "X-Think-Key-OpenAI": ALL.openai });
    expect(post.headers["content-type"]).toBe("application/json");
  });

  it("go with a message to AI 生成 on an article: its provider's key and the one its pictures are drawn with", async () => {
    vault.keys = ALL;
    const calls = server({ agent: "anthropic", ai: "anthropic", image: null });
    await api.startAgent("article", "a1", { text: "hi", files: [] });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toBe("/api/articles/a1/ai");
    expect(keysSent(post)).toEqual({ "X-Think-Key-Anthropic": ALL.anthropic, "X-Think-Key-OpenAI": ALL.openai });
  });

  it("go with a transcript: the key that hears and the one that tidies, no other", async () => {
    vault.keys = ALL;
    let calls = server({ speech: "whisper-large-v3", ai: "anthropic" });
    await api.transcribeArticle("a1");
    expect(keysSent(calls.find((c) => c.method === "POST")!)).toEqual({ "X-Think-Key-Groq": ALL.groq, "X-Think-Key-Anthropic": ALL.anthropic });
    calls = server({ speech: "whisper-1", ai: "openai" });
    await api.transcribeArticle("a1");
    expect(keysSent(calls.find((c) => c.method === "POST")!)).toEqual({ "X-Think-Key-OpenAI": ALL.openai });
  });

  it("sends none this browser does not have (the server says which is missing)", async () => {
    vault.keys = { groq: ALL.groq };
    const calls = server();
    await api.translateArticle("a1");
    expect(keysSent(calls.find((c) => c.method === "POST")!)).toEqual({});
  });

  it("go with nothing else: no other request carries a key, or even opens the vault", async () => {
    vault.keys = ALL;
    const calls = server();
    await api.translationProgress("a1");
    await api.cancelTranslation("a1");
    await api.transcriptionProgress("a1");
    await api.cancelTranscription("a1");
    await api.agentOverview("space", "s1");
    await api.stopAgent("space", "s1", "j1");
    await api.aiSettings();
    await api.saveAiSettings({ provider: "anthropic", model: "m", effort: "low" });
    await api.saveSpeechSettings({ model: "whisper-1" });
    await api.me();
    await api.listSpaces();
    await api.getArticle("a1");
    await api.saveElements("s1", { upserts: [], deletes: [] });
    expect(calls.flatMap((c) => Object.keys(keysSent(c)))).toEqual([]);
    expect(vault.asked).toBe(0);
  });

  it("tries a key in the body of its own request, which the server does not keep", async () => {
    const calls = server();
    const bodies: string[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => { bodies.push(String(init.body)); return real(url, init); });
    await api.checkAiKey("openai", ALL.openai);
    await api.checkSpeechKey(ALL.groq);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["POST /api/settings/ai-keys/openai/check", "POST /api/settings/groq/check"]);
    expect(bodies.map((b) => JSON.parse(b))).toEqual([{ apiKey: ALL.openai }, { apiKey: ALL.groq }]);
    expect(calls.flatMap((c) => Object.keys(keysSent(c)))).toEqual([]);
  });
});
