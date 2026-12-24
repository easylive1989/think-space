import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentJob, AgentThreadView } from "@think/shared";
import { makeApp, login } from "./helpers";
import { createClaudeAgent } from "../src/infrastructure/ai/claude-agent";
import { FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";

// one AI entry (docs/superpowers/specs/2026-12-16-one-ai-entry-design.md 3): AI 生成 on an article or a board reads
// the site as 問 AI does (its scope, the named, read_highlights, never another inbox article), and the threads of every
// place are listed together
let claude: Awaited<ReturnType<typeof startFakeClaude>>;
beforeAll(async () => { claude = await startFakeClaude(); });
afterAll(() => claude.close());

const setup = async () => {
  const made = makeApp({ agentModels: [createClaudeAgent({ baseURL: claude.url })] });
  return { ...made, cookie: await login(made.app) };
};
type Made = Awaited<ReturnType<typeof setup>>;
const call = (m: Made, method: string, path: string, body?: unknown, cookie: string | null = m.cookie) =>
  m.app.request(path, {
    method,
    headers: { ...(cookie ? { cookie } : {}), "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
async function said(m: Made, at: string, text: string, more: Record<string, unknown> = {}): Promise<AgentJob> {
  const res = await call(m, "POST", `${at}/ai`, { files: [], text, ...more });
  expect(res.status, await res.clone().text()).toBe(202);
  const job = (await res.json()) as AgentJob;
  await m.services.agents.idle();
  const view = (await (await call(m, "GET", `${at}/ai/threads/${job.threadId}`)).json()) as AgentThreadView;
  return view.jobs.find((j) => j.id === job.id)!;
}
const script = (...tools: unknown[]) => `工具：${JSON.stringify(tools)}`;
const results = () => claude.requests.at(-1).messages
  .flatMap((msg: any) => Array.isArray(msg.content) ? msg.content.filter((b: any) => b.type === "tool_result") : [])
  .map((b: any) => { try { return JSON.parse(b.content); } catch { return b.content; } });

describe("AI on an article or a board reads as 問 AI does", () => {
  it("on an article: read_highlights, answers with where things came from, and keeps to the scope it is given", async () => {
    const m = await setup();
    const read = m.services.reading.createFolder("讀書");
    const work = m.services.reading.createFolder("工作");
    const here = m.services.reading.createArticle({ title: "這篇", body: "開頭。", folderId: work.id });
    const inside = m.services.reading.createArticle({ title: "複利 讀書", body: "複利在讀書。", folderId: read.id });
    const outside = m.services.reading.createArticle({ title: "複利 工作", body: "複利在工作。", folderId: work.id });
    const job = await said(m, `/api/articles/${here.id}`, script(
      { name: "search", input: { query: "複利" } },
      { name: "read_other_article", input: { id: outside.id } },
      { name: "read_other_article", input: { id: here.id } },
    ), { within: { folders: [read.id] } });
    expect(job.within).toEqual({ folders: [read.id] });
    expect(job.steps.map((s) => s.ok)).toEqual([true, false, true]);
    const found = results()[0].articles.map((a: any) => a.id);
    expect(found).toContain(inside.id);
    expect(found).not.toContain(outside.id);
    const request = claude.requests.at(-1);
    expect(request.tools.map((t: any) => t.name)).toEqual(expect.arrayContaining(["edit_article", "read_highlights", "search"]));
    // still the article's agent (the fakes know it by its first words), with 問 AI's rules after it
    expect(request.system).toContain("你正在幫使用者處理他打開的這篇文章");
    expect(request.system).toContain("[[id|名稱]]");
    expect(request.system).toContain("read_highlights");
    // the web is searched only when the message turns it on
    expect(request.tools.some((t: any) => t.type?.startsWith("web_search"))).toBe(false);
  });

  it("on an article: another inbox article is read only when the question names it", async () => {
    const m = await setup();
    const here = m.services.reading.createArticle({ title: "這篇", body: "開頭。" });
    const held = (await (await call(m, "POST", "/api/inbox/articles", { title: "收件匣的", body: "收件匣的字" })).json()).article;
    const job = await said(m, `/api/articles/${here.id}`, script({ name: "read_other_article", input: { id: held.id } }));
    expect(job.steps.map((s) => s.ok)).toEqual([false]);
    const named = await said(m, `/api/articles/${here.id}`, `${script({ name: "read_other_article", input: { id: held.id } })}\n\n[[${held.id}|收件匣的]]`);
    expect(named.steps.map((s) => s.ok)).toEqual([true]);
  });

  it("on a board (free and mind map): read_highlights and 問 AI's rules", async () => {
    const m = await setup();
    for (const kind of ["canvas", "mindmap"] as const) {
      const space = m.services.spaces.create("白板", kind === "canvas" ? undefined : kind);
      await said(m, `/api/spaces/${space.id}`, "只回答");
      const request = claude.requests.at(-1);
      expect(request.tools.map((t: any) => t.name), kind).toContain("read_highlights");
      expect(request.system, kind).toContain("[[id|名稱]]");
    }
  });
});

describe("GET /api/ai/threads", () => {
  it("lists the threads of 問 AI, of every article and of every board, the newest first, with the place's name", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "原子習慣筆記", body: "開頭。" });
    const s = m.services.spaces.create("習慣白板");
    const onA = await said(m, `/api/articles/${a.id}`, "只回答 精簡");
    const onAsk = await said(m, "/api/ask", "只回答 問");
    const onS = await said(m, `/api/spaces/${s.id}`, "只回答 延伸");
    const res = await call(m, "GET", "/api/ai/threads");
    expect(res.status).toBe(200);
    const { threads } = await res.json();
    expect(threads.map((t: any) => [t.id, t.scope, t.scopeId, t.name ?? null])).toEqual([
      [onS.threadId, "space", s.id, "習慣白板"],
      [onAsk.threadId, "ask", "site", null],
      [onA.threadId, "article", a.id, "原子習慣筆記"],
    ]);
  });

  it("names a place that is gone as gone", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "會刪掉", body: "開頭。" });
    await said(m, `/api/articles/${a.id}`, "只回答 問");
    m.services.reading.deleteArticle(a.id);
    const { threads } = await (await call(m, "GET", "/api/ai/threads")).json();
    expect(threads).toEqual([expect.objectContaining({ scope: "article", scopeId: a.id, gone: true })]);
  });

  it("is the owner's: a visitor gets the same 401", async () => {
    const m = await setup();
    const visitor = await call(m, "GET", "/api/ai/threads", undefined, null);
    const other = await call(m, "GET", "/api/ask/ai/threads", undefined, null);
    expect(visitor.status).toBe(401);
    expect(await visitor.text()).toBe(await other.text());
  });
});
