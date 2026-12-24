import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PASSWORD, startTestServer, think } from "./helpers";
import { FakeTranslator } from "../../server/test/fakes/fake-translator";
import { TranslateError } from "../../server/src/application/translator";

let url: string;
let stop: () => Promise<void>;
const translator = new FakeTranslator();
const files = mkdtempSync(join(tmpdir(), "think-cli-translation-"));
const env = { THINK_POLL_MS: "20" };
const KEY = "sk-ant-good-1234";
/** what the commands after the first two translate with */
const keyed = { ...env, THINK_ANTHROPIC_KEY: KEY };

async function owner(method: string, path: string, body?: unknown) {
  const login = await fetch(`${url}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  return fetch(`${url}${path}`, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
}

beforeAll(async () => {
  const s = await startTestServer({ translator });
  url = s.url;
  stop = () => s.server.shutdown();
});
afterAll(async () => { await stop(); });

describe("think article translate", () => {
  it("says which environment variable the key goes in when it is not set, pointing at a local translation too", async () => {
    const created = await think(url, ["inbox", "add", "Key", "--text", "Hello."]);
    const r = await think(url, ["article", "translate", created.json.article.id], { env });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("THINK_ANTHROPIC_KEY");
    expect(r.stderr).toContain("think article translation set");
    expect(r.json).toEqual({ error: "no_api_key", env: "THINK_ANTHROPIC_KEY" });
    expect(translator.calls).toEqual([]);
    // another provider's key is no use: the one AI 翻譯 is set to is asked for
    await owner("PUT", "/api/settings/ai", { provider: "openai", model: "gpt-6.1-sol", effort: "medium" });
    const other = await think(url, ["article", "translate", created.json.article.id], { env: { ...env, THINK_ANTHROPIC_KEY: KEY } });
    expect(other.json).toEqual({ error: "no_api_key", env: "THINK_OPENAI_KEY" });
    expect(other.stderr).toContain("THINK_OPENAI_KEY");
    expect(other.stderr + other.stdout).not.toContain(KEY);
  });

  it("translates with the key in the environment, sending only the one needed, and prints the article the translation replaced", async () => {
    await owner("PUT", "/api/settings/ai", { provider: "anthropic", model: "claude-haiku-5-5", effort: "low" });
    const created = await think(url, ["inbox", "add", "Thinking", "--text", "One.\n\nTwo."]);
    const id = created.json.article.id;
    const sent: Record<string, string>[] = [];
    const spy: typeof fetch = (input, init) => {
      const headers = { ...(init?.headers as Record<string, string>) };
      for (const k of Object.keys(headers)) if (!k.toLowerCase().startsWith("x-think-key-")) delete headers[k];
      if (Object.keys(headers).length) sent.push({ path: new URL(String(input)).pathname, ...headers });
      return fetch(input, init);
    };
    const r = await think(url, ["article", "translate", id], {
      env: { ...env, THINK_ANTHROPIC_KEY: ` ${KEY} `, THINK_OPENAI_KEY: "sk-proj-good-1234", THINK_GOOGLE_KEY: "AIza-good-1234" }, fetch: spy,
    });
    expect(r.code).toBe(0);
    expect(r.json.article).toMatchObject({ id, version: 2, title: "譯:Thinking", body: "譯:One.\n\n譯:Two." });
    expect(r.json.url).toContain(`/read/${id}`);
    expect((await think(url, ["article", "read", id])).json.article).toMatchObject({ title: "譯:Thinking", version: 2 });
    // the key went with the one request that starts the translation, and no other; the server ran with it
    expect(sent).toEqual([{ path: `/api/articles/${id}/translate`, "X-Think-Key-Anthropic": KEY }]);
    expect(translator.calls.every((c) => c.settings.apiKey === KEY)).toBe(true);
    expect(r.stdout + r.stderr).not.toContain(KEY);
  });

  it("never sends a key over plain http to another machine", async () => {
    const r = await think("http://think.example", ["article", "translate", "a1"], {
      env: { ...env, THINK_ANTHROPIC_KEY: KEY }, fetch: async () => { throw new Error("must not be called"); },
    });
    expect(r.code).toBe(1);
    expect(r.stderr).not.toContain("must not be called");
  });

  it("fails when the translation is cancelled (from the web) while it waits", async () => {
    const created = await think(url, ["inbox", "add", "Cancelled", "--text", "x"]);
    const id = created.json.article.id;
    translator.held = true;
    try {
      const running = think(url, ["article", "translate", id], { env: keyed });
      await new Promise((r) => setTimeout(r, 60));
      expect((await owner("POST", `/api/articles/${id}/translate/cancel`)).status).toBeLessThan(300);
      const r = await running;
      expect(r.code).toBe(1);
      expect(r.json).toEqual({ error: "cancelled" });
      expect(r.stderr).toContain("取消");
    } finally {
      translator.release();
    }
  });

  it("fails with the reason when the quota is used up, pointing at a local translation", async () => {
    const created = await think(url, ["inbox", "add", "Busy", "--text", "x"]);
    translator.answer = () => { throw new TranslateError("rate_limited", "x"); };
    try {
      const r = await think(url, ["article", "translate", created.json.article.id], { env: keyed });
      expect(r.code).toBe(1);
      expect(r.json).toMatchObject({ error: "rate_limited" });
      expect(r.stderr).toContain("think article translation set");
    } finally {
      translator.answer = null;
    }
  });
});

describe("think article translation set", () => {
  it("puts a translation made elsewhere in place of the article, from a file or stdin", async () => {
    const created = await think(url, ["article", "create", "Local", "--text", "See [[abc|A]]."]);
    const id = created.json.article.id;
    const zh = join(files, "zh.md");
    writeFileSync(zh, "請見 [[abc|A]]。");
    const r = await think(url, ["article", "translation", "set", id, "--base", "1", "--title", "本機", "--file", zh]);
    expect(r.code).toBe(0);
    expect(r.json.article).toMatchObject({ title: "本機", body: "請見 [[abc|A]]。", version: 2 });
    const piped = await think(url, ["article", "translation", "set", id, "--base", "2", "--stdin"], { stdin: "再見 [[abc|A]]。" });
    expect(piped.json.article).toMatchObject({ title: "本機", body: "再見 [[abc|A]]。", version: 3 });
  });

  it("is a conflict, writing nothing, when the article changed since it was read", async () => {
    const created = await think(url, ["article", "create", "Stale", "--text", "x"]);
    const id = created.json.article.id;
    await think(url, ["article", "update", id, "--base", "1", "--text", "y"]);
    const r = await think(url, ["article", "translation", "set", id, "--base", "1", "--text", "譯"]);
    expect(r.code).toBe(3);
    expect(r.json).toMatchObject({ error: "conflict", version: 2 });
    expect((await think(url, ["article", "read", id])).json.article).toMatchObject({ body: "y", version: 2 });
  });

  it("refuses one that lost a mention unless forced, and one without --base or text", async () => {
    const created = await think(url, ["article", "create", "Mention", "--text", "See [[abc|A]]."]);
    const id = created.json.article.id;
    const lost = await think(url, ["article", "translation", "set", id, "--base", "1", "--text", "請見。"]);
    expect(lost.code).toBe(1);
    expect(lost.json).toEqual({ error: "mentions_changed", missing: "abc" });
    expect((await think(url, ["article", "translation", "set", id, "--base", "1", "--text", "請見。", "--force"])).code).toBe(0);
    expect((await think(url, ["article", "translation", "set", id, "--text", "請見。"])).stderr).toContain("--base");
    expect((await think(url, ["article", "translation", "set", id, "--base", "1"])).stderr).toContain("沒有譯文");
  });

  it("is listed in the help", async () => {
    const help = await think(url, ["article", "translation", "set", "--help"]);
    expect(help.stdout).toContain("--base");
    expect((await think(url, [])).stdout).toContain("article translation set");
  });

  it("has no delete and no separate translation to print any more", async () => {
    expect((await think(url, [])).stdout).not.toContain("article translation delete");
  });
});
