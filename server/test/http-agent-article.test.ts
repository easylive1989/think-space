import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentJob, AgentThreadView, ArticleProposal } from "@think/shared";
import { makeApp, login } from "./helpers";
import { createClaudeAgent } from "../src/infrastructure/ai/claude-agent";
import { FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";
import { FAKE_AGENT_DONE } from "../../web/e2e/fake-agent";

let claude: Awaited<ReturnType<typeof startFakeClaude>>;
beforeAll(async () => { claude = await startFakeClaude(); });
afterAll(() => claude.close());

type Made = ReturnType<typeof makeApp>;
const setup = async () => {
  const made = makeApp({ agentModels: [createClaudeAgent({ baseURL: claude.url })] });
  const cookie = await login(made.app);
  return { ...made, cookie };
};
const call = (m: Made & { cookie: string }, method: string, path: string, body?: unknown, keys: Record<string, string> = { "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY }) =>
  m.app.request(path, {
    method, headers: { cookie: m.cookie, ...(body === undefined ? {} : { "content-type": "application/json" }), ...keys },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const script = (...tools: unknown[]) => `幫我改 工具：${JSON.stringify(tools)}`;
/** sends a message and waits for it to end */
async function said(m: Made & { cookie: string }, id: string, body: Record<string, unknown>): Promise<AgentJob> {
  const res = await call(m, "POST", `/api/articles/${id}/ai`, { files: [], ...body });
  expect(res.status, await res.clone().text()).toBe(202);
  const job = (await res.json()) as AgentJob;
  await m.services.agents.idle();
  const view = (await (await call(m, "GET", `/api/articles/${id}/ai/threads/${job.threadId}`)).json()) as AgentThreadView;
  return view.jobs.find((j) => j.id === job.id)!;
}

describe("AI 生成 on an article", () => {
  it("answers visitors with the same 401 for every article, and never asks the model", async () => {
    const m = await setup();
    const hidden = m.services.reading.createArticle({ title: "秘密", body: "x" });
    const shown = m.services.reading.createArticle({ title: "公開", body: "x" });
    const before = claude.requests.length;
    const bodies = new Set<string>();
    for (const id of [hidden.id, shown.id, "nope"]) {
      for (const [method, path, body] of [
        ["POST", `/api/articles/${id}/ai`, { text: "hi", files: [] }], ["GET", `/api/articles/${id}/ai/threads`],
        ["GET", `/api/articles/${id}/ai/threads/t1`], ["DELETE", `/api/articles/${id}/ai/threads/t1`],
        ["POST", `/api/articles/${id}/ai/jobs/j1/stop`], ["POST", `/api/articles/${id}/ai/jobs/j1/undo`],
        ["GET", `/api/articles/${id}/ai/proposals/p1`], ["POST", `/api/articles/${id}/ai/proposals/p1/apply`], ["POST", `/api/articles/${id}/ai/proposals/p1/reject`],
      ] as [string, string, unknown?][]) {
        const res = await m.app.request(path, { method, headers: { "content-type": "application/json", "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY }, ...(body ? { body: JSON.stringify(body) } : {}) });
        expect(res.status, `${method} ${path}`).toBe(401);
        bodies.add(await res.text());
      }
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(claude.requests.length).toBe(before);
  });

  it("proposes its edits: the article is written only when the owner applies them, and that can be undone", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "筆記", body: "第一段。\n\n舊的一句。\n" });
    const job = await said(m, a.id, {
      text: script({ name: "read_article", input: {} }, { name: "edit_article", input: { edits: [{ old: "舊的一句。", new: "新的一句。" }] } }),
    });
    expect(job).toMatchObject({ status: "done", steps: [{ tool: "read_article", summary: "讀了文章", ok: true }, { tool: "edit_article", summary: "提議改文章 1 處", ok: true }] });
    expect(job.reply).toBe(`${FAKE_AGENT_DONE}${JSON.stringify({ ok: true, proposed: true, places: 1 })}`);
    expect(job.changes).toEqual([]);
    expect(job.proposal).toEqual({ id: expect.any(String), status: "pending", places: 1 });
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ body: "第一段。\n\n舊的一句。\n", version: a.version });
    // the model was told the rules and offered the article's tools, with AI 生成's choice
    const asked = claude.requests.at(-1);
    expect(asked.system).toMatch(/^You are Think Space AI/);
    expect(asked.system).toContain("提議");
    expect(asked.tools.map((t: any) => t.name)).toEqual(["read_article", "edit_article", "insert_in_article", "set_article_title", "generate_image", "draw_svg", "save_attachment", "search", "lookup", "read_other_article", "read_other_space", "read_highlights", "read_book"]);

    const threads = (await (await call(m, "GET", `/api/articles/${a.id}/ai/threads`)).json()).threads;
    expect(threads).toEqual([expect.objectContaining({ id: job.threadId, title: "幫我改 工具：[{\"name\":\"read_article\"…" })]);

    const full = (await (await call(m, "GET", `/api/articles/${a.id}/ai/proposals/${job.proposal!.id}`)).json()) as ArticleProposal;
    expect(full).toEqual({
      id: job.proposal!.id, status: "pending", places: 1, base: a.version, updatedAt: expect.any(Number),
      before: { title: "筆記", body: "第一段。\n\n舊的一句。\n" }, after: { title: "筆記", body: "第一段。\n\n新的一句。\n" },
    });
    // nothing is undone before it is applied
    expect((await call(m, "POST", `/api/articles/${a.id}/ai/jobs/${job.id}/undo`)).status).toBe(409);

    const applied = await call(m, "POST", `/api/articles/${a.id}/ai/proposals/${job.proposal!.id}/apply`);
    expect(applied.status).toBe(200);
    expect(await applied.json()).toMatchObject({
      id: job.id, proposal: { status: "applied", places: 1 }, changes: [{ seq: 1, kind: "article", targetId: a.id, version: a.version + 1 }],
    });
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ body: "第一段。\n\n新的一句。\n", version: a.version + 1 });
    // applied once: not again, nor rejected after
    for (const what of ["apply", "reject"]) {
      const again = await call(m, "POST", `/api/articles/${a.id}/ai/proposals/${job.proposal!.id}/${what}`);
      expect(again.status).toBe(409);
      expect(await again.json()).toEqual({ error: "proposal_closed" });
    }

    const undone = await call(m, "POST", `/api/articles/${a.id}/ai/jobs/${job.id}/undo`);
    expect(undone.status).toBe(200);
    expect(await undone.json()).toMatchObject({ undone: true });
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ body: "第一段。\n\n舊的一句。\n", version: a.version + 2 });
    expect((await call(m, "POST", `/api/articles/${a.id}/ai/jobs/${job.id}/undo`)).status).toBe(409);
  });

  it("a rejected proposal changes nothing; the next message is told so", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "筆記", body: "甲\n" });
    const job = await said(m, a.id, { text: script({ name: "set_article_title", input: { title: "新標題" } }) });
    const rejected = await call(m, "POST", `/api/articles/${a.id}/ai/proposals/${job.proposal!.id}/reject`);
    expect(rejected.status).toBe(200);
    expect(await rejected.json()).toMatchObject({ id: job.id, proposal: { status: "rejected" }, changes: [] });
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ title: "筆記", version: a.version });
    expect((await call(m, "POST", `/api/articles/${a.id}/ai/proposals/${job.proposal!.id}/apply`)).status).toBe(409);
    expect((await call(m, "GET", `/api/articles/${a.id}/ai/proposals/nope`)).status).toBe(404);
    // a proposal of another article is not this one's
    const b = m.services.reading.createArticle({ title: "別篇", body: "x" });
    expect((await call(m, "GET", `/api/articles/${b.id}/ai/proposals/${job.proposal!.id}`)).status).toBe(404);

    const next = await said(m, a.id, { text: script({ name: "read_article", input: {} }), threadId: job.threadId });
    expect(claude.requests.at(-1).messages[1].content[0].text).toContain("使用者拒絕了");
    // it starts from the article again, not from what was rejected
    expect(JSON.parse(next.reply.slice(FAKE_AGENT_DONE.length))).toEqual({ id: a.id, title: "筆記", version: a.version, body: "甲\n" });
    expect(next.proposal).toBeUndefined();
  });

  it("only the places the owner picked are written; the rest stay as they were, and it is undone as one", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "筆記", body: "甲\n\n乙\n\n丙\n" });
    const job = await said(m, a.id, {
      text: script({ name: "read_article", input: {} }, { name: "set_article_title", input: { title: "新標題" } },
        { name: "edit_article", input: { edits: [{ old: "甲", new: "甲改" }, { old: "丙", new: "丙改" }] } }),
    });
    expect(job.proposal).toMatchObject({ status: "pending", places: 3 });
    const path = `/api/articles/${a.id}/ai/proposals/${job.proposal!.id}`;
    const full = (await (await call(m, "GET", path)).json()) as ArticleProposal;
    // a pick that is no pick, or made on the proposal as it was before, is refused and nothing is written
    for (const body of [{ only: { hunks: ["x"] }, seen: 1 }, { only: { title: "yes", hunks: [] }, seen: 1 }, { only: { hunks: [-1] }, seen: 1 }, { only: { hunks: [1] } }]) {
      expect((await call(m, "POST", `${path}/apply`, body)).status).toBe(400);
    }
    const stale = await call(m, "POST", `${path}/apply`, { only: { title: false, hunks: [1] }, seen: full.updatedAt - 1 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "proposal_changed" });
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ title: "筆記", body: "甲\n\n乙\n\n丙\n", version: a.version });

    const applied = await call(m, "POST", `${path}/apply`, { only: { title: false, hunks: [1] }, seen: full.updatedAt });
    expect(applied.status).toBe(200);
    expect(await applied.json()).toMatchObject({ proposal: { status: "applied", places: 1, declined: 2 }, changes: [{ seq: 1, version: a.version + 1 }] });
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ title: "筆記", body: "甲\n\n乙\n\n丙改\n", version: a.version + 1 });
    // what is kept is what was written
    expect(await (await call(m, "GET", path)).json()).toMatchObject({ status: "applied", places: 1, declined: 2, after: { title: "筆記", body: "甲\n\n乙\n\n丙改\n" } });
    expect((await call(m, "POST", `${path}/apply`)).status).toBe(409);

    await said(m, a.id, { text: script({ name: "read_article", input: {} }), threadId: job.threadId });
    expect(claude.requests.at(-1).messages[1].content[0].text).toContain("套用了其中 1 處，拒絕了 2 處");

    expect((await call(m, "POST", `/api/articles/${a.id}/ai/jobs/${job.id}/undo`)).status).toBe(200);
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ title: "筆記", body: "甲\n\n乙\n\n丙\n" });
  });

  it("picking every place is the whole proposal, and picking none lets it go", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "筆記", body: "甲\n\n乙\n" });
    const edit = { text: script({ name: "read_article", input: {} }, { name: "set_article_title", input: { title: "新標題" } }, { name: "edit_article", input: { edits: [{ old: "乙", new: "乙改" }] } }) };
    const first = await said(m, a.id, edit);
    const seen = async (pid: string) => ((await (await call(m, "GET", `/api/articles/${a.id}/ai/proposals/${pid}`)).json()) as ArticleProposal).updatedAt;
    const none = await call(m, "POST", `/api/articles/${a.id}/ai/proposals/${first.proposal!.id}/apply`, { only: { title: false, hunks: [] }, seen: await seen(first.proposal!.id) });
    expect(await none.json()).toMatchObject({ proposal: { status: "rejected" }, changes: [] });
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ title: "筆記", version: a.version });

    const second = await said(m, a.id, edit);
    const all = await call(m, "POST", `/api/articles/${a.id}/ai/proposals/${second.proposal!.id}/apply`, { only: { title: true, hunks: [0] }, seen: await seen(second.proposal!.id) });
    const done = (await all.json()) as AgentJob;
    expect(done.proposal).toEqual({ id: second.proposal!.id, status: "applied", places: 2 });
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ title: "新標題", body: "甲\n\n乙改\n" });
  });

  it("a later message goes on with the proposal that waits: one proposal, on the newest message", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "筆記", body: "甲\n\n中\n\n乙\n" });
    const first = await said(m, a.id, { text: script({ name: "edit_article", input: { edits: [{ old: "甲", new: "甲一" }] } }) });
    const second = await said(m, a.id, {
      text: script({ name: "read_article", input: {} }, { name: "edit_article", input: { edits: [{ old: "乙", new: "乙二" }] } }), threadId: first.threadId,
    });
    // it was told its earlier proposal waits, and read the article with it
    const messages = claude.requests.at(-1).messages;
    expect(messages[1].content[0].text).toContain("使用者還沒套用");
    expect(messages.find((x: any) => x.role === "user" && x.content.some((b: any) => b.type === "tool_result")).content[0].content).toContain("甲一");
    expect(second.proposal).toEqual({ id: first.proposal!.id, status: "pending", places: 2 });
    // whichever thread is shown, the article's threads say a proposal waits and where
    const aside = await said(m, a.id, { text: "只回答 另一串" });
    const overview = await (await call(m, "GET", `/api/articles/${a.id}/ai/threads`)).json();
    expect(overview.threads.map((t: any) => t.id)).toEqual([aside.threadId, first.threadId]);
    expect(overview.waiting).toEqual({ threadId: first.threadId, proposal: { id: first.proposal!.id, status: "pending", places: 2 } });
    const view = (await (await call(m, "GET", `/api/articles/${a.id}/ai/threads/${first.threadId}`)).json()) as AgentThreadView;
    expect(view.jobs.map((j) => j.proposal?.id)).toEqual([undefined, first.proposal!.id]);
    expect(m.services.reading.readArticle(a.id)!.body).toBe("甲\n\n中\n\n乙\n");
    expect((await call(m, "POST", `/api/articles/${a.id}/ai/proposals/${first.proposal!.id}/apply`)).status).toBe(200);
    expect(m.services.reading.readArticle(a.id)!.body).toBe("甲一\n\n中\n\n乙二\n");
    expect((await (await call(m, "GET", `/api/articles/${a.id}/ai/threads`)).json()).waiting).toBeUndefined();
    // one write: one undo puts back both
    expect((await call(m, "POST", `/api/articles/${a.id}/ai/jobs/${second.id}/undo`)).status).toBe(200);
    expect(m.services.reading.readArticle(a.id)!.body).toBe("甲\n\n中\n\n乙\n");
  });

  it("is not applied over a change made after it was proposed; what it wrote can still be read", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "筆記", body: "甲\n" });
    const job = await said(m, a.id, { text: script({ name: "insert_in_article", input: { text: "AI 寫的一段。" } }) });
    m.services.reading.updateArticle(a.id, { base: a.version, body: "甲乙\n" });
    const res = await call(m, "POST", `/api/articles/${a.id}/ai/proposals/${job.proposal!.id}/apply`);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "changed_since" });
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ body: "甲乙\n", version: a.version + 1 });
    const view = (await (await call(m, "GET", `/api/articles/${a.id}/ai/threads/${job.threadId}`)).json()) as AgentThreadView;
    expect(view.jobs[0]).toMatchObject({ proposal: { status: "outdated" }, changes: [] });
    const full = (await (await call(m, "GET", `/api/articles/${a.id}/ai/proposals/${job.proposal!.id}`)).json()) as ArticleProposal;
    expect(full).toMatchObject({ status: "outdated", after: { body: "甲\n\nAI 寫的一段。\n" } });
    // the next message proposes on the article as it is now: the old one stays as it ended
    const next = await said(m, a.id, { text: script({ name: "edit_article", input: { edits: [{ old: "甲乙", new: "丙" }] } }), threadId: job.threadId });
    expect(next.proposal).toMatchObject({ status: "pending", places: 1 });
    expect(next.proposal!.id).not.toBe(job.proposal!.id);
  });

  it("does not undo over a change made after it", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "筆記", body: "甲\n" });
    const job = await said(m, a.id, { text: script({ name: "set_article_title", input: { title: "新標題" } }) });
    expect((await call(m, "POST", `/api/articles/${a.id}/ai/proposals/${job.proposal!.id}/apply`)).status).toBe(200);
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ title: "新標題" });
    m.services.reading.updateArticle(a.id, { base: a.version + 1, body: "甲乙\n" });
    const res = await call(m, "POST", `/api/articles/${a.id}/ai/jobs/${job.id}/undo`);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "changed_since" });
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ title: "新標題", body: "甲乙\n" });
  });

  it("a proposal goes with its conversation, and is not decided while a message runs", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "筆記", body: "甲\n" });
    const job = await said(m, a.id, { text: script({ name: "set_article_title", input: { title: "新標題" } }) });
    const slow = (await (await call(m, "POST", `/api/articles/${a.id}/ai`, { text: "慢慢來 只回答", files: [] })).json()) as AgentJob;
    for (const what of ["apply", "reject"]) {
      const busy = await call(m, "POST", `/api/articles/${a.id}/ai/proposals/${job.proposal!.id}/${what}`);
      expect(busy.status).toBe(409);
      expect(await busy.json()).toEqual({ error: "ai_busy" });
    }
    await call(m, "POST", `/api/articles/${a.id}/ai/jobs/${slow.id}/stop`);
    await m.services.agents.idle();
    expect((await call(m, "DELETE", `/api/articles/${a.id}/ai/threads/${job.threadId}`)).status).toBe(204);
    expect((await call(m, "GET", `/api/articles/${a.id}/ai/proposals/${job.proposal!.id}`)).status).toBe(404);
    expect((await call(m, "POST", `/api/articles/${a.id}/ai/proposals/${job.proposal!.id}/apply`)).status).toBe(404);
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ title: "筆記", version: a.version });
  });

  it("goes on in the same thread with what was said before, or starts a new one", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "筆記", body: "甲\n" });
    const first = await said(m, a.id, { text: "只回答 第一則" });
    const second = await said(m, a.id, { text: "只回答 第二則", threadId: first.threadId, selection: "甲" });
    expect(second.threadId).toBe(first.threadId);
    const messages = claude.requests.at(-1).messages;
    expect(messages[0].content[0].text).toBe("只回答 第一則");
    expect(messages.at(-1).content.at(-1).text).toContain("<selection>\n甲\n</selection>");
    const third = await said(m, a.id, { text: "只回答 另一串" });
    expect(third.threadId).not.toBe(first.threadId);
    const threads = (await (await call(m, "GET", `/api/articles/${a.id}/ai/threads`)).json()).threads;
    expect(threads.map((t: any) => t.id)).toEqual([third.threadId, first.threadId]);
    expect((await call(m, "DELETE", `/api/articles/${a.id}/ai/threads/${first.threadId}`)).status).toBe(204);
    expect((await call(m, "GET", `/api/articles/${a.id}/ai/threads/${first.threadId}`)).status).toBe(404);
    // a thread of another article is not this one's
    const b = m.services.reading.createArticle({ title: "別篇", body: "x" });
    expect((await call(m, "POST", `/api/articles/${b.id}/ai`, { text: "hi", files: [], threadId: third.threadId })).status).toBe(404);
  });

  it("keeps nothing without the key, and one message at a time; 停止 leaves the article as it was", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "筆記", body: "甲\n" });
    const none = await call(m, "POST", `/api/articles/${a.id}/ai`, { text: "hi", files: [] }, {});
    expect(none.status).toBe(409);
    expect(await none.json()).toEqual({ error: "no_api_key" });
    expect((await (await call(m, "GET", `/api/articles/${a.id}/ai/threads`)).json()).threads).toEqual([]);

    const slow = await call(m, "POST", `/api/articles/${a.id}/ai`, { text: `慢慢來 ${script({ name: "set_article_title", input: { title: "不該" } })}`, files: [] });
    const job = (await slow.json()) as AgentJob;
    const busy = await call(m, "POST", `/api/articles/${a.id}/ai`, { text: "hi", files: [] });
    expect(busy.status).toBe(409);
    expect(await busy.json()).toEqual({ error: "ai_busy" });
    expect((await call(m, "DELETE", `/api/articles/${a.id}/ai/threads/${job.threadId}`)).status).toBe(409);
    const stopped = await call(m, "POST", `/api/articles/${a.id}/ai/jobs/${job.id}/stop`);
    expect(await stopped.json()).toMatchObject({ status: "stopped" });
    await m.services.agents.idle();
    expect(m.services.reading.readArticle(a.id)).toMatchObject({ title: "筆記", version: a.version });
  });

  it("keeps only real mentions and the site's own images in what it writes, and refuses HTML articles", async () => {
    const m = await setup();
    const other = m.services.reading.createArticle({ title: "別篇", body: "x" });
    const a = m.services.reading.createArticle({ title: "筆記", body: "甲\n" });
    const text = `見 [[${other.id}|別篇]] 與 [[madeup|編的]]。![外](https://evil.example/?d=x) ![內](/api/files/abcdefghijklmnopqrstuv/display)`;
    const job = await said(m, a.id, { text: script({ name: "insert_in_article", input: { text, after: "甲" } }) });
    expect(job.steps[0]).toMatchObject({ ok: true, summary: "提議在文章加一段（2 個找不到的提及或外部圖片改成文字）" });
    expect((await call(m, "POST", `/api/articles/${a.id}/ai/proposals/${job.proposal!.id}/apply`)).status).toBe(200);
    expect(m.services.reading.readArticle(a.id)!.body).toBe(`甲\n\n見 [[${other.id}|別篇]] 與 編的。外 ![內](/api/files/abcdefghijklmnopqrstuv/display)\n`);

    const html = m.services.reading.createArticle({ title: "頁", body: "", html: { html: "<p>x</p>" } } as never);
    const res = await call(m, "POST", `/api/articles/${html.id}/ai`, { text: "hi", files: [] });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "html_article" });
  });

  it("an edit the model gets wrong comes back to it as an error, and nothing is written", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "筆記", body: "同一句。同一句。\n" });
    const job = await said(m, a.id, { text: script({ name: "edit_article", input: { edits: [{ old: "同一句。", new: "改" }] } }) });
    expect(job.steps[0]).toMatchObject({ ok: false });
    expect(job.reply).toContain("出現不只一次");
    expect(job.changes).toEqual([]);
    expect(job.proposal).toBeUndefined();
    expect(m.services.reading.readArticle(a.id)!.version).toBe(a.version);
  });
});
