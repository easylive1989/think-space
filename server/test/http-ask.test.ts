import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentJob, AgentThreadView } from "@think/shared";
import { makeApp, login, json } from "./helpers";
import { createClaudeAgent } from "../src/infrastructure/ai/claude-agent";
import { FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";
import { defaultChapters, makeEpub, makePdf } from "../../web/e2e/book-fixtures";
import { FAKE_SEARCH_QUERY, FAKE_SEARCH_TITLE } from "../../web/e2e/fake-agent";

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
async function asked(m: Made, text: string, more: Record<string, unknown> = {}): Promise<AgentJob> {
  const res = await call(m, "POST", "/api/ask/ai", { files: [], text, ...more });
  expect(res.status, await res.clone().text()).toBe(202);
  const job = (await res.json()) as AgentJob;
  await m.services.agents.idle();
  const view = (await (await call(m, "GET", `/api/ask/ai/threads/${job.threadId}`)).json()) as AgentThreadView;
  return view.jobs.find((j) => j.id === job.id)!;
}
const script = (...tools: unknown[]) => `工具：${JSON.stringify(tools)}`;
/** the tool results the model was given in the last request, parsed when they are JSON */
const results = () => claude.requests.at(-1).messages
  .flatMap((msg: any) => Array.isArray(msg.content) ? msg.content.filter((b: any) => b.type === "tool_result") : [])
  .map((b: any) => { try { return JSON.parse(b.content); } catch { return b.content; } });

describe("問 AI", () => {
  it("reads the site and answers, without writing, a picture or the web", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "複利筆記", body: "複利是時間的朋友。" });
    const job = await asked(m, script(
      { name: "search", input: { query: "複利" } },
      { name: "read_other_article", input: { id: a.id } },
      { name: "edit_article", input: { edits: [{ old: "複利", new: "改" }] } },
    ));
    expect(job.steps.map((s) => [s.tool, s.ok])).toEqual([["search", true], ["read_other_article", true], ["edit_article", false]]);
    const request = claude.requests.at(-1);
    const names = (request.tools ?? []).map((t: any) => t.name);
    expect(names.sort()).toEqual(["lookup", "read_book", "read_highlights", "read_other_article", "read_other_space", "search"]);
    expect(request.tools.some((t: any) => t.type?.startsWith("web_search"))).toBe(false);
    expect(request.system).toContain("[[id|名稱]]");
    expect(m.services.reading.readArticle(a.id)!.body).toBe("複利是時間的朋友。");
    expect(results()[1]).toMatchObject({ id: a.id, body: "複利是時間的朋友。" });
  });

  it("searches the web only when the question turns it on, with the rules for it, and remembers it on the message", async () => {
    const m = await setup();
    const job = await asked(m, "搜尋網路 只回答", { webSearch: true });
    expect(job.status).toBe("done");
    expect(job.webSearch).toBe(true);
    expect(job.steps).toEqual([{ tool: "web_search", summary: `搜尋了網路：${FAKE_SEARCH_QUERY}`, ok: true }]);
    expect(job.reply).toContain(FAKE_SEARCH_TITLE);
    const request = claude.requests.at(-1);
    expect(request.tools.at(-1)).toMatchObject({ type: "web_search_20250305" });
    expect(request.system).toContain("搜尋網路");
    // the next one, off: no web, no rules for it, and the thread still says which one searched
    const next = await asked(m, "搜尋網路 只回答", { threadId: job.threadId });
    expect(next.webSearch).toBeUndefined();
    expect(next.steps).toEqual([]);
    expect((claude.requests.at(-1).tools ?? []).some((t: any) => t.type?.startsWith("web_search"))).toBe(false);
    expect(claude.requests.at(-1).system).not.toContain("使用者打開了「搜尋網路」");
    const view = (await (await call(m, "GET", `/api/ask/ai/threads/${job.threadId}`)).json()) as AgentThreadView;
    expect(view.jobs.map((j) => j.webSearch ?? false)).toEqual([true, false]);
    // only a boolean
    expect((await call(m, "POST", "/api/ask/ai", { files: [], text: "問", webSearch: "yes" })).status).toBe(400);
  });

  it("keeps to its scope, says what it is, and remembers it on the message", async () => {
    const m = await setup();
    const read = m.services.reading.createFolder("讀書");
    const deep = m.services.reading.createFolder("原子習慣", read.id);
    const work = m.services.reading.createFolder("工作");
    const inside = m.services.reading.createArticle({ title: "複利 A", body: "複利在裡面", folderId: deep.id });
    const outside = m.services.reading.createArticle({ title: "複利 B", body: "複利在外面", folderId: work.id });
    const space = m.services.spaces.create("複利白板");
    const job = await asked(m, script(
      { name: "search", input: { query: "複利" } },
      { name: "read_other_article", input: { id: outside.id } },
      { name: "read_other_space", input: { id: space.id } },
      { name: "lookup", input: { ids: [inside.id, outside.id] } },
    ), { within: { folders: [read.id] } });
    expect(job.within).toEqual({ folders: [read.id] });
    const [found, readOut, readSpace, looked] = results();
    expect(found.articles.map((x: any) => x.id)).toEqual([inside.id]);
    expect(found.spaces).toEqual([]);
    expect(readOut).toContain("不在這次問的範圍裡");
    expect(readSpace).toContain("不在這次問的範圍裡");
    expect(looked.map((x: any) => x.status)).toEqual(["ok", "outside"]);
    expect(JSON.stringify(claude.requests.at(-1).messages[0])).toContain("文件的資料夾（含子資料夾）：讀書");
  });

  it("reads a book's highlights, and never an article of the inbox", async () => {
    const m = await setup();
    const { book } = await m.services.books.upload({ data: makePdf({ pages: 2 }), title: "原子習慣" });
    m.services.highlights.create({ quote: "每天進步 1%", doc: { kind: "book", id: book.id }, locator: { kind: "pdf", page: 1 } });
    const held = await (await call(m, "POST", "/api/inbox/articles", { title: "收件匣的複利", body: "複利在收件匣" })).json();
    const job = await asked(m, script(
      { name: "read_highlights", input: { doc: book.id } },
      { name: "search", input: { query: "收件匣" } },
      { name: "read_other_article", input: { id: held.article.id } },
    ));
    expect(job.steps.map((s) => s.ok)).toEqual([true, true, false]);
    const [hl, found] = results();
    expect(hl).toMatchObject({ doc: book.id, kind: "book", title: "原子習慣", highlights: [{ quote: "每天進步 1%" }] });
    expect(found.articles).toEqual([]);
    // and out of scope: books not chosen
    await asked(m, script({ name: "read_highlights", input: { doc: book.id } }), { within: { spaces: "all" } });
    expect(results()[0]).toContain("不在這次問的範圍裡");
    // a deleted article's highlights are not a book's: not read, whatever books are in
    const gone = m.services.reading.createArticle({ title: "刪掉的", body: "刪掉的文章的字" });
    m.services.highlights.create({ quote: "刪掉的文章", doc: { kind: "article", id: gone.id }, locator: { kind: "article", start: 0, prefix: "", suffix: "" } });
    m.services.reading.deleteArticle(gone.id);
    await asked(m, script({ name: "read_highlights", input: { doc: gone.id } }), { within: { books: "all" } });
    expect(results()[0]).toContain("不在這次問的範圍裡");
  });

  it("reads a book's words: its contents, a chapter, words found in it, by its 書庫 id too", async () => {
    const m = await setup();
    const { book } = await m.services.books.upload({ data: makeEpub({ title: "深入理解 AI Agent", chapters: defaultChapters(3, 5) }), title: "深入理解 AI Agent" });
    const listed = m.services.listedBooks.create({ title: "深入理解 AI Agent" });
    m.services.listedBooks.linkEbook(listed.id, book.id);
    const job = await asked(m, script(
      { name: "read_book", input: { id: book.id } },
      { name: "read_book", input: { id: book.id, from: 3 } },
      { name: "read_book", input: { id: listed.id, find: "段落標記2-4" } },
    ));
    expect(job.steps.map((s) => [s.ok, s.summary])).toEqual([
      [true, "讀了《深入理解 AI Agent》第 1–3 章"], [true, "讀了《深入理解 AI Agent》第 3 章"], [true, "在《深入理解 AI Agent》找「段落標記2-4」"],
    ]);
    const [all, third, found] = results();
    expect(all).toMatchObject({ book: { id: book.id, title: "深入理解 AI Agent", format: "epub" }, unit: "chapter", total: 3, next: null });
    expect(all.toc.map((t: any) => t.title)).toEqual(["第 1 章", "第 2 章", "第 3 章"]);
    expect(third.parts).toEqual([expect.objectContaining({ n: 3, text: expect.stringContaining("段落標記3-5") })]);
    expect(found.matches).toEqual([expect.objectContaining({ at: 2, snippet: expect.stringContaining("段落標記2-4") })]);
    expect(claude.requests.at(-1).system).toContain("read_book");
  });

  it("reads a long book a part at a time, and says why a book cannot be read", async () => {
    const m = await setup();
    const { book } = await m.services.books.upload({ data: makeEpub({ title: "很長的書", chapters: defaultChapters(2, 1500) }), title: "很長的書" });
    const paper = m.services.listedBooks.create({ title: "紙本書" });
    const job = await asked(m, script(
      { name: "read_book", input: { id: book.id } },
      { name: "read_book", input: { id: paper.id } },
      { name: "read_book", input: { id: "沒有這本" } },
    ));
    expect(job.steps.map((s) => s.ok)).toEqual([true, false, false]);
    const [first, paperSaid, none] = results();
    expect(first.next).toMatchObject({ from: 1, at: expect.any(Number) });
    expect(first.parts.map((p: any) => p.text).join("").length).toBeLessThanOrEqual(20_000);
    const more = await asked(m, script({ name: "read_book", input: { id: book.id, from: first.next.from, at: first.next.at } }));
    expect(more.steps[0]!.ok).toBe(true);
    expect(results()[0].parts[0]).toMatchObject({ n: 1, from: first.next.at });
    expect(paperSaid).toContain("沒有電子書檔");
    expect(none).toContain("找不到書");
  });

  it("reads a book only within its scope, unless the question names it", async () => {
    const m = await setup();
    const { book } = await m.services.books.upload({ data: makeEpub({ title: "範圍外的書", chapters: defaultChapters(1, 3) }), title: "範圍外的書" });
    const other = await m.services.books.upload({ data: makeEpub({ title: "範圍裡的書", chapters: defaultChapters(1, 3), salt: "other" }), title: "範圍裡的書" });
    await asked(m, script({ name: "read_book", input: { id: book.id } }), { within: { books: [other.book.id] } });
    expect(results()[0]).toContain("不在這次問的範圍裡");
    await asked(m, `${script({ name: "read_book", input: { id: book.id } })}\n\n[[${book.id}|範圍外的書]]`, { within: { books: [other.book.id] } });
    expect(results()[0]).toMatchObject({ book: { id: book.id }, parts: [expect.objectContaining({ n: 1 })] });
  });

  it("is told what the question names, and which tool reads it (a book is not read as an article)", async () => {
    const m = await setup();
    const { book } = await m.services.books.upload({ data: makeEpub({ title: "指定的書", chapters: defaultChapters(1, 3) }), title: "指定的書" });
    const paper = m.services.listedBooks.create({ title: "紙本書" });
    const a = m.services.reading.createArticle({ title: "指定的文章", body: "字" });
    const s = (await (await call(m, "POST", "/api/spaces", { name: "指定的白板" })).json()) as { id: string };
    const ids = [book.id, paper.id, a.id, s.id];
    const job = await asked(m, `${script(
      { name: "read_other_article", input: { id: book.id } },
      { name: "read_book", input: { id: a.id } },
      { name: "lookup", input: { ids: [a.id] } },
      { name: "read_other_space", input: { id: book.id } },
      { name: "read_other_article", input: { id: "沒有這篇" } },
    )}\n\n${ids.map((id) => `[[${id}|名稱]]`).join(" ")}`);
    const request = claude.requests.at(-1);
    const said = JSON.stringify(request.messages);
    expect(said).toContain(`- ${book.id}：書，用 read_book 讀`);
    expect(said).toContain(`- ${paper.id}：紙本書`);
    expect(said).toContain(`- ${a.id}：文章，用 read_other_article 讀`);
    expect(said).toContain(`- ${s.id}：白板，用 read_other_space 讀`);
    const got = results();
    expect(got[0]).toBe(`「${book.id}」是書，不是文章：請改用 read_book 讀。`);
    expect(got[1]).toBe(`「${a.id}」是文章，不是書：請改用 read_other_article 讀。`);
    expect(got[3]).toBe(`「${book.id}」是書，不是白板：請改用 read_book 讀。`);
    expect(got[4]).toContain("找不到文章");
    expect(job.steps.map((x) => x.ok)).toEqual([false, false, true, false, false]);
    expect(request.system).toContain("不要沿用以前的結論");
  });

  it("does not say an inbox article is there when the question does not name it", async () => {
    const m = await setup();
    const held = (await (await call(m, "POST", "/api/inbox/articles", { title: "沒指定的", body: "字" })).json()).article;
    await asked(m, script({ name: "read_book", input: { id: held.id } }));
    expect(results()[0]).toContain("找不到書");
  });

  it("keeps threads on their own, and nothing to undo", async () => {
    const m = await setup();
    const first = await asked(m, "只回答 你好");
    const again = await asked(m, "只回答 再一次", { threadId: first.threadId });
    expect(again.threadId).toBe(first.threadId);
    const threads = (await (await call(m, "GET", "/api/ask/ai/threads")).json()).threads;
    expect(threads.map((t: any) => t.id)).toEqual([first.threadId]);
    // an article's threads are not these
    const a = m.services.reading.createArticle({ title: "x", body: "y" });
    expect((await (await call(m, "GET", `/api/articles/${a.id}/ai/threads`)).json()).threads).toEqual([]);
    expect((await call(m, "POST", `/api/ask/ai/jobs/${first.id}/undo`)).status).toBe(404);
    expect((await call(m, "DELETE", `/api/ask/ai/threads/${first.threadId}`)).status).toBe(204);
    expect((await (await call(m, "GET", "/api/ask/ai/threads")).json()).threads).toEqual([]);
  });

  it("takes a picture with the question, and reads what the question names whatever the scope", async () => {
    const m = await setup();
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    const job = await asked(m, "只回答 這張圖", { files: [{ kind: "image", name: "a.png", mediaType: "image/png", base64: png }] });
    expect(job.files).toBe(1);
    expect(JSON.stringify(claude.requests.at(-1).messages)).toContain(png);
    const f = m.services.reading.createFolder("工作");
    const out = m.services.reading.createArticle({ title: "範圍外", body: "外面的字" });
    const named = await asked(m, `${script({ name: "read_other_article", input: { id: out.id } })}\n\n[[${out.id}|範圍外]]`, { within: { folders: [f.id] } });
    expect(named.status).toBe("done");
    expect(JSON.stringify(results())).toContain("外面的字");
    expect(JSON.stringify(claude.requests.at(-1).messages)).toContain("使用者指定的");
  });

  it("reads an inbox article only when the question names it (加上正在看的)", async () => {
    const m = await setup();
    const held = (await (await call(m, "POST", "/api/inbox/articles", { title: "收件匣的複利", body: "複利在收件匣" })).json()).article;
    const other = (await (await call(m, "POST", "/api/inbox/articles", { title: "另一篇", body: "別篇收件匣的字" })).json()).article;
    const job = await asked(m, `${script(
      { name: "read_other_article", input: { id: held.id } },
      { name: "read_other_article", input: { id: other.id } },
    )}\n\n[[${held.id}|收件匣的複利]]`);
    expect(job.steps.map((s) => s.ok)).toEqual([true, false]);
    expect(JSON.stringify(results())).toContain("複利在收件匣");
    expect(JSON.stringify(results())).not.toContain("別篇收件匣的字");
  });

  it("takes no article's selection, and a scope only as it is written", async () => {
    const m = await setup();
    for (const extra of [{ selection: "x" }, { within: { folders: "all" } }, { within: { boards: "all" } }]) {
      expect((await call(m, "POST", "/api/ask/ai", { files: [], text: "問", ...extra })).status).toBe(400);
    }
  });

  it("is the owner's: a visitor gets the same 401, a read-only token cannot ask", async () => {
    const m = await setup();
    const bodies = new Set<string>();
    for (const [method, path] of [["POST", "/api/ask/ai"], ["GET", "/api/ask/ai/threads"], ["GET", "/api/ask/ai/threads/x"],
      ["DELETE", "/api/ask/ai/threads/x"], ["POST", "/api/ask/ai/jobs/x/stop"]] as const) {
      const res = await call(m, method, path, method === "POST" ? { files: [], text: "問" } : undefined, null);
      expect(res.status, `${method} ${path}`).toBe(401);
      bodies.add(await res.text());
    }
    expect(bodies.size).toBe(1);
    const { token } = await (await m.app.request("/api/tokens", { method: "POST", ...json({ name: "部落格", readOnly: true }, m.cookie) })).json();
    const res = await m.app.request("/api/ask/ai", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ files: [], text: "問" }) });
    expect(res.status).toBe(403);
    expect((await m.app.request("/api/ask/ai/threads", { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
  });
});
