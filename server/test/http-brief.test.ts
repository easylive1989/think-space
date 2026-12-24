import { describe, it, expect, vi } from "vitest";
import { DEFAULT_BRIEF_PROMPT } from "@think/shared";
import { makeApp, login, json } from "./helpers";
import { BriefError, type BriefAsk, type BriefWriter } from "../src/application/brief-writer";
import type { AiConfig } from "../src/application/ai-settings";
import { GIST_MAX_TOKENS, SECTIONS_SCHEMA, SECTIONS_SYSTEM, sectionsSystem } from "../src/domain/brief-sections";

const KEY = "sk-ant-good-1234";
const OPENAI_KEY = "sk-openai-good-1234";

/** writes what it is given back as a brief (or what `next` says), and remembers what it was asked */
class FakeBriefWriter implements BriefWriter {
  asks: { ask: BriefAsk; settings: AiConfig }[] = [];
  next: (() => Promise<string>) | undefined;
  /** holds a model to a schema, as Claude's does */
  structured: boolean;
  constructor(public provider: "anthropic" | "openai" = "anthropic") {
    this.structured = provider === "anthropic";
  }
  /** 逐段大意's answer, or what `nextSections` says */
  nextSections: ((ask: BriefAsk) => Promise<string>) | undefined;
  async write(ask: BriefAsk, settings: AiConfig, signal: AbortSignal, onText: (d: string) => void) {
    this.asks.push({ ask, settings });
    if (ask.system.startsWith("You split")) {
      if (this.nextSections) return this.nextSections(ask);
      // a part every fourth block of what it was given, in JSON when asked with a schema
      const numbers = [...ask.text.matchAll(/^\[(\d+)\]/gm)].map((m) => Number(m[1])).filter((_, i) => i % 4 === 0);
      if (ask.schema) return JSON.stringify({ parts: numbers.map((n) => ({ block: n, time: "", title: `第 ${n} 塊起`, gist: `從第 ${n} 塊開始的大意。` })) });
      return numbers.map((n) => `${n} | 第 ${n} 塊起 | 從第 ${n} 塊開始的大意。`).join("\n");
    }
    if (this.next) return this.next();
    const answer = `這篇在講 ${/Title: (.*)/.exec(ask.text)?.[1]}。\n- 重點一\n- 重點二`;
    for (const piece of answer.match(/[\s\S]{1,5}/g)!) { if (signal.aborted) throw signal.reason; onText(piece); }
    return answer;
  }
}

function setup() {
  const claude = new FakeBriefWriter("anthropic");
  const openai = new FakeBriefWriter("openai");
  const made = makeApp({ briefWriters: [claude, openai] });
  const send = (method: string, path: string, body?: unknown, cookie?: string, headers: Record<string, string> = {}) =>
    made.app.request(path, body === undefined ? { method, headers: { ...(cookie ? { cookie } : {}), ...headers } } : { method, ...json(body, cookie), headers: { ...json(body, cookie).headers, ...headers } });
  const held = (title = "收件匣的文章", body = "內文") => made.services.reading.sendToInbox({ title, body, sourceUrl: `https://example.com/${encodeURIComponent(title)}` }).article;
  return { ...made, claude, openai, send, held };
}

describe("AI 簡介 API", () => {
  it("answers visitors with the same 401 everywhere, whatever exists", async () => {
    const { send, held, claude } = setup();
    const a = held();
    const bodies = new Set<string>();
    for (const [method, path, body] of [
      ["POST", `/api/articles/${a.id}/brief`], ["POST", "/api/articles/nope/brief"], ["GET", `/api/articles/${a.id}/brief`],
      ["POST", `/api/articles/${a.id}/brief/cancel`], ["GET", "/api/settings/brief"],
      ["PUT", "/api/settings/brief", { provider: "anthropic", model: "claude-haiku-5-5", effort: "low", prompt: "x" }],
    ] as [string, string, unknown?][]) {
      const res = await send(method, path, body, undefined, { "X-Think-Key-Anthropic": KEY });
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(claude.asks).toEqual([]);
  });

  it("writes a brief in the background and keeps it as the summary, leaving the article as it was", async () => {
    const s = setup();
    const owner = await login(s.app);
    const a = s.held("一篇文章", "很長的內文");
    const before = s.services.reading.getInboxArticle(a.id)!;
    const started = await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
    expect(started.status).toBe(202);
    await s.services.briefs.settled(a.id);
    const after = s.services.reading.getInboxArticle(a.id)!;
    expect(after.summary).toBe("這篇在講 一篇文章。\n- 重點一\n- 重點二");
    expect(after.brief).toMatchObject({ model: "claude-haiku-5-5" });
    expect([after.title, after.body, after.version, after.updatedAt, after.inboxSince]).toEqual([before.title, before.body, before.version, before.updatedAt, before.inboxSince]);
    // the default model is the cheapest, with low effort; the rules and the article in their own tags
    expect(s.claude.asks[0]!.settings).toMatchObject({ provider: "anthropic", model: "claude-haiku-5-5", effort: "low", apiKey: KEY });
    expect(s.claude.asks[0]!.ask.system).toMatch(/^You write a short brief/);
    expect(s.claude.asks[0]!.ask.text).toContain(`<instructions>\n${DEFAULT_BRIEF_PROMPT}\n</instructions>`);
    expect(s.claude.asks[0]!.ask.text).toContain("<article>\nTitle: 一篇文章\nSource: example.com\n\n很長的內文\n</article>");
    expect(await (await s.send("GET", `/api/articles/${a.id}/brief`, undefined, owner)).json()).toEqual({ state: "idle" });
    // read with the article, in the inbox
    expect(await (await s.send("GET", `/api/inbox/${a.id}`, undefined, owner)).json()).toMatchObject({ summary: after.summary, brief: { model: "claude-haiku-5-5" } });
  });

  it("stays the article's summary once it is kept in 文件, until the owner writes their own", async () => {
    const s = setup();
    const owner = await login(s.app);
    const a = s.held();
    await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
    await s.services.briefs.settled(a.id);
    s.services.reading.keepArticle(a.id, null);
    const kept = await (await s.send("GET", `/api/articles/${a.id}`, undefined, owner)).json();
    expect(kept).toMatchObject({ summary: expect.stringContaining("重點一"), brief: { model: "claude-haiku-5-5" } });
    // 文件 has no AI 簡介
    const again = await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
    expect([again.status, await again.json()]).toEqual([409, { error: "not_in_inbox" }]);
    // the owner's own summary is not AI's
    await s.send("PATCH", `/api/articles/${a.id}`, { summary: "我自己寫的" }, owner);
    const mine = await (await s.send("GET", `/api/articles/${a.id}`, undefined, owner)).json();
    expect(mine.summary).toBe("我自己寫的");
    expect(mine.brief).toBeUndefined();
  });

  it("uses the owner's model and prompt, and refuses an empty prompt", async () => {
    const s = setup();
    const owner = await login(s.app);
    expect(await (await s.send("GET", "/api/settings/brief", undefined, owner)).json()).toEqual({
      provider: "anthropic", model: "claude-haiku-5-5", effort: "low", prompt: DEFAULT_BRIEF_PROMPT, defaultPrompt: DEFAULT_BRIEF_PROMPT, sections: true,
    });
    const empty = await s.send("PUT", "/api/settings/brief", { provider: "anthropic", model: "claude-haiku-5-5", effort: "low", prompt: "  \n " }, owner);
    expect([empty.status, await empty.json()]).toEqual([400, { error: "invalid_prompt" }]);
    const put = await s.send("PUT", "/api/settings/brief", { provider: "openai", model: "gpt-6-luna", effort: "medium", prompt: " 用三個重點 " }, owner);
    expect(await put.json()).toMatchObject({ provider: "openai", model: "gpt-6-luna", effort: "medium", prompt: "用三個重點" });
    const a = s.held();
    // the chosen provider's key only
    const noKey = await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
    expect([noKey.status, await noKey.json()]).toEqual([409, { error: "no_api_key" }]);
    await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-OpenAI": OPENAI_KEY });
    await s.services.briefs.settled(a.id);
    expect(s.claude.asks).toEqual([]);
    expect(s.openai.asks[0]!.ask.text).toContain("<instructions>\n用三個重點\n</instructions>");
    // back to the default: not written down
    await s.send("PUT", "/api/settings/brief", { provider: "openai", model: "gpt-6-luna", effort: "medium", prompt: DEFAULT_BRIEF_PROMPT }, owner);
    expect(s.db.prepare("SELECT value FROM meta WHERE key = 'brief.prompt'").get()).toBeUndefined();
  });

  it("says why it failed, without the key, and leaves the summary as it was", async () => {
    const s = setup();
    const owner = await login(s.app);
    const a = s.held();
    s.claude.next = async () => { throw new BriefError("error", `upstream said no to ${KEY}`); };
    await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
    await s.services.briefs.settled(a.id);
    const failed = await (await s.send("GET", `/api/articles/${a.id}/brief`, undefined, owner)).json();
    expect(failed).toMatchObject({ state: "failed", reason: "error" });
    expect(JSON.stringify(failed)).not.toContain(KEY);
    s.claude.next = async () => { throw new BriefError("refused", "refused"); };
    await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
    await s.services.briefs.settled(a.id);
    expect(await (await s.send("GET", `/api/articles/${a.id}/brief`, undefined, owner)).json()).toMatchObject({ state: "failed", reason: "refused" });
    s.claude.next = async () => "   ";
    await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
    await s.services.briefs.settled(a.id);
    expect(await (await s.send("GET", `/api/articles/${a.id}/brief`, undefined, owner)).json()).toMatchObject({ state: "failed", reason: "empty" });
    expect(s.services.reading.getInboxArticle(a.id)!.summary).toBeUndefined();
  });

  it("shows what is written so far, and keeps nothing when stopped", async () => {
    const s = setup();
    const owner = await login(s.app);
    const a = s.held();
    let finish!: (text: string) => void;
    s.claude.write = async (_ask, _s, signal, onText) => {
      onText("寫到一半");
      return new Promise<string>((resolve, reject) => { finish = resolve; signal.addEventListener("abort", () => reject(signal.reason)); });
    };
    await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
    await new Promise((r) => setTimeout(r, 0));
    expect(await (await s.send("GET", `/api/articles/${a.id}/brief`, undefined, owner)).json()).toEqual({ state: "running", text: "寫到一半" });
    // asked again while it runs: the same run
    expect((await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY })).status).toBe(202);
    expect(await (await s.send("POST", `/api/articles/${a.id}/brief/cancel`, undefined, owner)).json()).toEqual({ state: "idle" });
    finish("太晚了");
    await new Promise((r) => setTimeout(r, 0));
    expect(s.services.reading.getInboxArticle(a.id)!.summary).toBeUndefined();
  });

  it("is told of a podcast episode that has only its notes", async () => {
    const s = setup();
    const owner = await login(s.app);
    const a = s.services.reading.sendToInbox({ title: "一集", body: "節目說明", sourceUrl: "https://pod.test/1" }).article;
    s.db.prepare("UPDATE articles SET audio_url = 'https://pod.test/1.mp3' WHERE id = ?").run(a.id);
    await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
    await s.services.briefs.settled(a.id);
    expect(s.services.reading.getInboxArticle(a.id)!.brief).toMatchObject({ notesOnly: true });
  });

  describe("逐段大意", () => {
    const long = Array.from({ length: 16 }, (_, i) => `**${i}:00** · 第 ${i} 分鐘，${"說了很多話".repeat(30)}`).join("\n\n");

    it("writes the gists of a long article's parts with its brief, kept beside it and with it in 文件", async () => {
      const s = setup();
      const owner = await login(s.app);
      const a = s.held("長的一集", long);
      const before = s.services.reading.getInboxArticle(a.id)!;
      await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
      await s.services.briefs.settled(a.id);
      const asks = s.claude.asks.filter((x) => x.ask.system.startsWith("You split"));
      expect(asks).toHaveLength(1);
      expect(asks[0]!.ask.text).toContain(`<instructions>\n${DEFAULT_BRIEF_PROMPT}\n</instructions>`);
      const read = await (await s.send("GET", `/api/inbox/${a.id}`, undefined, owner)).json();
      expect(read.briefSections).toMatchObject({ model: "claude-haiku-5-5", sections: [
        { title: "第 1 塊起", at: "0:00" }, { title: "第 5 塊起", at: "4:00" }, { title: "第 9 塊起", at: "8:00" }, { title: "第 13 塊起", at: "12:00" }] });
      expect(read.briefSections.sections[1].anchor).toMatch(/^4:00·第4分鐘,說了很多話/);
      expect(read.briefSections.sections[1].anchor).toHaveLength(40);
      const after = s.services.reading.getInboxArticle(a.id)!;
      expect([after.version, after.updatedAt, after.body]).toEqual([before.version, before.updatedAt, before.body]);
      s.services.reading.keepArticle(a.id, null);
      expect((await (await s.send("GET", `/api/articles/${a.id}`, undefined, owner)).json()).briefSections.sections).toHaveLength(4);
    });

    it("gives the gists their own budget, and asks a writer that holds a model to a schema for JSON in it", async () => {
      const s = setup();
      const owner = await login(s.app);
      const a = s.held("長的", long);
      await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
      await s.services.briefs.settled(a.id);
      const [brief] = s.claude.asks.filter((x) => !x.ask.system.startsWith("You split"));
      const [gists] = s.claude.asks.filter((x) => x.ask.system.startsWith("You split"));
      expect(brief!.ask.maxTokens).toBeUndefined();
      expect(gists!.ask).toMatchObject({ maxTokens: GIST_MAX_TOKENS, schema: SECTIONS_SCHEMA });
      expect(gists!.ask.system).toBe(sectionsSystem(true));
      expect(s.services.reading.getInboxArticle(a.id)!.briefSections!.sections).toHaveLength(4);
      // GPT: no schema, one line a part, the same budget
      await s.send("PUT", "/api/settings/brief", { provider: "openai", model: "gpt-6-luna", effort: "medium", prompt: DEFAULT_BRIEF_PROMPT }, owner);
      const b = s.held("另一篇長的", long);
      await s.send("POST", `/api/articles/${b.id}/brief`, undefined, owner, { "X-Think-Key-OpenAI": OPENAI_KEY });
      await s.services.briefs.settled(b.id);
      const [gpt] = s.openai.asks.filter((x) => x.ask.system.startsWith("You split"));
      expect(gpt!.ask.schema).toBeUndefined();
      expect(gpt!.ask).toMatchObject({ maxTokens: GIST_MAX_TOKENS, system: SECTIONS_SYSTEM });
      expect(s.services.reading.getInboxArticle(b.id)!.briefSections!.sections).toHaveLength(4);
    });

    it("says in the server's log why the gists failed: an answer it could not read, or the writer's own reason", async () => {
      const s = setup();
      const owner = await login(s.app);
      const a = s.held("長的", long);
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        s.claude.nextSections = async () => "看不懂的回答";
        await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
        await s.services.briefs.settled(a.id);
        const said = logged.mock.calls.map((c) => String(c[0]));
        expect(said.filter((x) => x.includes("none of the answer could be read"))).toHaveLength(2);
        expect(said.some((x) => x.includes("try 2") && x.includes("看不懂的回答"))).toBe(true);
        expect(said.at(-1)).toMatch(/逐段大意.*empty/);
        logged.mockClear();
        s.claude.nextSections = async () => { throw new BriefError("error", `Claude stopped at max_tokens (64000 output tokens) ${KEY}`); };
        await s.send("POST", `/api/articles/${a.id}/brief?sections=1`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
        await s.services.briefs.settled(a.id);
        const last = String(logged.mock.calls.at(-1)?.[0]);
        expect(last).toMatch(/逐段大意.*error: Claude stopped at max_tokens/);
        expect(last).not.toContain(KEY);
      } finally {
        logged.mockRestore();
      }
    });

    it("asks of a short article for none, nor when turned off; asking for them alone is refused", async () => {
      const s = setup();
      const owner = await login(s.app);
      const short = s.held("短的", "只有一段");
      await s.send("POST", `/api/articles/${short.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
      await s.services.briefs.settled(short.id);
      expect(s.claude.asks.map((x) => x.ask.system.slice(0, 9))).toEqual(["You write"]);
      const again = await s.send("POST", `/api/articles/${short.id}/brief?sections=1`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
      expect([again.status, await again.json()]).toEqual([409, { error: "too_short" }]);
      const put = await s.send("PUT", "/api/settings/brief", { provider: "anthropic", model: "claude-haiku-5-5", effort: "low", prompt: DEFAULT_BRIEF_PROMPT, sections: false }, owner);
      expect(await put.json()).toMatchObject({ sections: false });
      const a = s.held("長的", long);
      await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
      await s.services.briefs.settled(a.id);
      expect(s.claude.asks.filter((x) => x.ask.system.startsWith("You split"))).toEqual([]);
      expect(s.services.reading.getInboxArticle(a.id)!.briefSections).toBeUndefined();
    });

    it("asks of a long article a window at a time, its parts joined in order", async () => {
      const s = setup();
      const owner = await login(s.app);
      const huge = Array.from({ length: 120 }, (_, i) => `**${i}:00** · ${"一句很長的話".repeat(100)}`).join("\n\n");
      const a = s.held("很長", huge);
      await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
      await s.services.briefs.settled(a.id);
      const asks = s.claude.asks.filter((x) => x.ask.system.startsWith("You split"));
      expect(asks.length).toBeGreaterThan(1);
      const parts = s.services.reading.getInboxArticle(a.id)!.briefSections!.sections;
      expect(parts.length).toBeGreaterThan(25);
      expect(parts.map((p) => Number(p.at!.split(":")[0]))).toEqual([...parts.map((p) => Number(p.at!.split(":")[0]))].sort((x, y) => x - y));
    });

    it("asks once more when an hour's answer has too few parts, keeps the fuller one, and logs what it dropped", async () => {
      const s = setup();
      const owner = await login(s.app);
      const hour = Array.from({ length: 61 }, (_, i) => `**${i}:00** · 第 ${i} 分鐘說的話，${"很多的話".repeat(10)}。`).join("\n\n");
      const a = s.held("一小時", hour);
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      let calls = 0;
      s.claude.nextSections = async () => JSON.stringify({ parts: calls++ === 0
        ? [{ block: 1, time: "", title: "開場", gist: "介紹。" }, { block: 999, time: "", title: "不見", gist: "被丟掉。" }]
        : [0, 15, 30, 45].map((m) => ({ block: m + 1, time: `${m}:00`, title: `第 ${m} 分鐘起`, gist: "大意。" })) });
      await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
      await s.services.briefs.settled(a.id);
      expect(calls).toBe(2);
      expect(s.services.reading.getInboxArticle(a.id)!.briefSections!.sections.map((p) => p.at)).toEqual(["0:00", "15:00", "30:00", "45:00"]);
      const logged = errors.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith("逐段大意"));
      expect(logged).toEqual([expect.stringMatching(/try 1: kept 1 parts \(at least 4 wanted\), dropped 1: block 999, time "": after the window$/)]);
      expect(logged.join()).not.toContain("被丟掉");
      errors.mockRestore();
    });

    it("asks once more when none of an answer's lines can be read, and says it is empty after that", async () => {
      const s = setup();
      const owner = await login(s.app);
      const a = s.held("長的", long);
      let calls = 0;
      s.claude.nextSections = async () => (++calls === 1 ? "以下是分段，但我沒有照格式寫。" : "| 區塊 | 標題 | 大意 |\n|---|---|---|\n| 1 | 開場 | 主題。 |\n| 5 | 中段 | 重點。 |");
      await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
      await s.services.briefs.settled(a.id);
      expect(calls).toBe(2);
      expect(s.services.reading.getInboxArticle(a.id)!.briefSections!.sections.map((p) => p.title)).toEqual(["開場", "中段"]);
      s.claude.nextSections = async () => "看不懂的回答";
      await s.send("POST", `/api/articles/${a.id}/brief?sections=1`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
      await s.services.briefs.settled(a.id);
      expect(await (await s.send("GET", `/api/articles/${a.id}/brief`, undefined, owner)).json()).toMatchObject({ state: "failed", reason: "empty", sections: true });
    });

    it("keeps the brief when only the gists fail, and writes them alone again", async () => {
      const s = setup();
      const owner = await login(s.app);
      const a = s.held("長的", long);
      s.claude.nextSections = async () => { throw new BriefError("rate_limited", "rate limited"); };
      await s.send("POST", `/api/articles/${a.id}/brief`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
      await s.services.briefs.settled(a.id);
      expect(s.services.reading.getInboxArticle(a.id)!.summary).toContain("這篇在講 長的");
      expect(await (await s.send("GET", `/api/articles/${a.id}/brief`, undefined, owner)).json()).toMatchObject({ state: "failed", reason: "rate_limited", sections: true });
      s.claude.nextSections = undefined;
      const briefAsks = s.claude.asks.filter((x) => !x.ask.system.startsWith("You split")).length;
      const again = await s.send("POST", `/api/articles/${a.id}/brief?sections=1`, undefined, owner, { "X-Think-Key-Anthropic": KEY });
      expect(await again.json()).toMatchObject({ state: "running", sections: true });
      await s.services.briefs.settled(a.id);
      expect(s.claude.asks.filter((x) => !x.ask.system.startsWith("You split")).length).toBe(briefAsks);
      expect(s.services.reading.getInboxArticle(a.id)!.briefSections!.sections).toHaveLength(4);
    });
  });
});
