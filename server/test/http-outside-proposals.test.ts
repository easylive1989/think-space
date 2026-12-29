import { describe, expect, it } from "vitest";
import { SpaceDraft, type AgentThreadView, type WaitingProposal } from "@think/shared";
import { connect, login, makeApp } from "./helpers";

/**
 * What the Claude connector and the CLI would change of an article or a board that is there is proposed, for the owner
 * to apply on the site (docs/superpowers/specs/2026-12-02-ai-proposals-design.md, Task 7).
 */

const API_TOKEN = "k".repeat(40);
type Made = ReturnType<typeof makeApp> & { cookie: string; claude: string };
const setup = async (): Promise<Made> => {
  const made = makeApp({ apiToken: API_TOKEN });
  const { tokens } = await connect(made.app, { allowWrite: true });
  return { ...made, cookie: await login(made.app), claude: tokens.access_token };
};
let rpcId = 0;
/** a tool called as the connector does (`token`: Claude's connection, or an API token; `more`: other headers) */
async function tool(m: Made, name: string, args: Record<string, unknown>, token = m.claude, more: Record<string, string> = {}) {
  const res = await m.app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, ...more },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }),
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  const text = body.result.content[0].text as string;
  return { isError: body.result.isError === true, text, value: body.result.isError ? undefined : JSON.parse(text) };
}
const owner = (m: Made, method: string, path: string, body?: unknown) => m.app.request(path, {
  method, headers: { cookie: m.cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
/** a request as the CLI sends it: the API token, and (unless `yes`) asking for its writes to be proposed */
const cli = (m: Made, method: string, path: string, body?: unknown, yes = false) => m.app.request(path, {
  method, headers: { authorization: `Bearer ${API_TOKEN}`, ...(yes ? {} : { "x-think-propose": "yes" }), ...(body === undefined ? {} : { "content-type": "application/json" }) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const waiting = async (m: Made) => ((await (await owner(m, "GET", "/api/proposals")).json()) as { waiting: WaitingProposal[] }).waiting;
const note = (m: Made) => m.services.reading.createArticle({ title: "筆記", body: "第一段\n\n第二段\n" });
function board(m: Made) {
  const space = m.services.spaces.create("白板");
  const o = m.services.canvas.open("owner", space.id)!;
  const d = new SpaceDraft(o.space, o.elements, o.revision);
  const sticky = d.addCard("sticky", { text: "甲", x: 0, y: 0 });
  m.services.canvas.save(space.id, d.batch());
  return { id: space.id, sticky };
}
const live = (m: Made, id: string) => m.services.canvas.open("owner", id)!.elements;

describe("the connector's edit of an article", () => {
  it("is proposed, not written; read again it is there; applied by the owner it is written and can be undone", async () => {
    const m = await setup();
    const a = note(m);
    const edited = await tool(m, "edit_article", { article: a.id, version: a.version, body: "第一段\n\n改過的第二段\n" });
    expect(edited.value).toMatchObject({ proposed: true, proposal: { places: 1, url: expect.stringContaining(`/read/${a.id}`) }, version: a.version });
    expect(edited.value.note).toContain("還沒有寫入");
    expect(m.services.reading.getArticle(a.id)!.body).toBe("第一段\n\n第二段\n");

    // read as proposed, and edited on from there (the same proposal)
    const read = await tool(m, "read_article", { article: a.id });
    expect(read.value).toMatchObject({ proposed: true, version: a.version, body: "第一段\n\n改過的第二段\n" });
    const more = await tool(m, "edit_article", { article: a.id, version: a.version, title: "新標題" });
    expect(more.value).toMatchObject({ proposed: true, proposal: { places: 2 }, title: "新標題" });

    const list = await waiting(m);
    expect(list).toMatchObject([{ scope: "article", scopeId: a.id, title: "筆記", places: 2, source: "Claude" }]);
    // it is a "message" of Claude's on the article's own thread of them: the owner decides it as any proposal
    const threads = (await (await owner(m, "GET", `/api/articles/${a.id}/ai/threads`)).json()) as { threads: { id: string; title: string }[]; waiting?: { threadId: string } };
    expect(threads.threads.map((t) => t.title)).toEqual(["Claude"]);
    expect(threads.waiting?.threadId).toBe(threads.threads[0]!.id);
    const view = (await (await owner(m, "GET", `/api/articles/${a.id}/ai/threads/${threads.threads[0]!.id}`)).json()) as AgentThreadView;
    expect(view.jobs).toMatchObject([{ source: "Claude", text: "", status: "done", proposal: { status: "pending", places: 2 } }]);

    const applied = await owner(m, "POST", `/api/articles/${a.id}/ai/proposals/${list[0]!.id}/apply`);
    expect(applied.status).toBe(200);
    expect(m.services.reading.getArticle(a.id)).toMatchObject({ title: "新標題", body: "第一段\n\n改過的第二段\n", version: a.version + 1 });
    expect(await waiting(m)).toEqual([]);
    expect((await owner(m, "POST", `/api/articles/${a.id}/ai/jobs/${view.jobs[0]!.id}/undo`)).status).toBe(200);
    expect(m.services.reading.getArticle(a.id)).toMatchObject({ title: "筆記", body: "第一段\n\n第二段\n" });
  });

  it("answers each of two edits sent at once with its own article's proposal", async () => {
    const m = await setup();
    const [a, b] = [note(m), note(m)];
    const res = await m.app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${m.claude}` },
      body: JSON.stringify([a, b].map((x, i) => ({
        jsonrpc: "2.0", id: `both-${i}`, method: "tools/call", params: { name: "edit_article", arguments: { article: x.id, version: x.version, title: `新${i}` } },
      }))),
    });
    const answers = (await res.json()) as { id: string; result: { content: { text: string }[] } }[];
    const urls = ["both-0", "both-1"].map((id) => JSON.parse(answers.find((r) => r.id === id)!.result.content[0]!.text).proposal.url as string);
    expect(urls).toEqual([expect.stringContaining(`/read/${a.id}`), expect.stringContaining(`/read/${b.id}`)]);
  });

  it("is a conflict on a version that is no more, and a proposal the article outran cannot be applied", async () => {
    const m = await setup();
    const a = note(m);
    expect((await tool(m, "edit_article", { article: a.id, version: a.version + 1, body: "x" })).text).toContain("被改過");
    await tool(m, "edit_article", { article: a.id, version: a.version, body: "Claude 的\n" });
    const [p] = await waiting(m);
    m.services.reading.updateArticle(a.id, { base: a.version, body: "我自己改的\n" });
    // one the article outran no longer waits for a yes, and cannot be applied
    expect(await waiting(m)).toEqual([]);
    const res = await owner(m, "POST", `/api/articles/${a.id}/ai/proposals/${p!.id}/apply`);
    expect([res.status, await res.json()]).toEqual([409, { error: "changed_since" }]);
    expect(m.services.reading.getArticle(a.id)!.body).toBe("我自己改的\n");
    // read again it is the article alone, and a new edit is a new proposal
    expect((await tool(m, "read_article", { article: a.id })).value.proposed).toBeUndefined();
  });

  it("is not held up by another's proposal the article outran", async () => {
    const m = await setup();
    const a = note(m);
    // a proposal of the site's own (no source) made on version 1, which the owner's edit outran
    const ai = m.services.agents.outside("article", a.id, "別人");
    ai.proposals.put({ base: a.version, content: { before: { title: a.title, body: a.body }, after: { title: a.title, body: "別人的\n" } }, places: 1 });
    m.services.reading.updateArticle(a.id, { base: a.version, body: "我自己改的\n" });
    const said = await tool(m, "edit_article", { article: a.id, version: m.services.reading.getArticle(a.id)!.version, body: "Claude 接著改的\n" });
    expect(said.value.proposed).toBe(true);
    expect((await waiting(m)).map((p) => p.source)).toEqual(["Claude"]);
  });

  it("creates what is new at once", async () => {
    const m = await setup();
    const made = await tool(m, "create_note", { title: "新筆記", body: "內文" });
    expect(made.value.proposed).toBeUndefined();
    expect(m.services.reading.getArticle(made.value.id)!.body).toBe("內文");
    const space = await tool(m, "create_space", { name: "新白板" });
    expect(m.services.spaces.list("owner").map((s) => s.id)).toContain(space.value.id);
    expect(await waiting(m)).toEqual([]);
  });
});

describe("the connector's writes on a board", () => {
  it("are proposed on a free board: added and changed, one proposal, applied by the owner", async () => {
    const m = await setup();
    const b = board(m);
    const added = await tool(m, "add_to_space", { space: b.id, items: [{ type: "sticky", text: "乙", x: 400, y: 0 }] });
    expect(added.value).toMatchObject({ proposed: true, proposal: { places: 1, url: expect.stringContaining(`/s/${b.id}`) } });
    expect(live(m, b.id).map((e) => e.text)).toEqual(["甲"]);
    // read as proposed, with the versions the next change is made on
    const read = await tool(m, "read_space", { space: b.id });
    expect(read.value.proposed).toBe(true);
    expect(read.value.elements.map((e: { text: string }) => e.text).sort()).toEqual(["乙", "甲"]);
    const first = read.value.elements.find((e: { id: string }) => e.id === b.sticky);
    const changed = await tool(m, "update_card", { space: b.id, id: b.sticky, version: first.version, text: "甲改" });
    expect(changed.value).toMatchObject({ proposed: true, proposal: { places: 2 } });
    expect(live(m, b.id).map((e) => e.text)).toEqual(["甲"]);

    const [p] = await waiting(m);
    expect(p).toMatchObject({ scope: "space", scopeId: b.id, title: "白板", places: 2, source: "Claude" });
    expect((await owner(m, "POST", `/api/spaces/${b.id}/ai/proposals/${p!.id}/apply`)).status).toBe(200);
    expect(live(m, b.id).map((e) => e.text).sort()).toEqual(["乙", "甲改"]);
  });

  it("are proposed on a mind map and a loop diagram", async () => {
    const m = await setup();
    const mind = m.services.spaces.create("心智圖", "mindmap");
    const root = live(m, mind.id)[0]!.id;
    expect((await tool(m, "add_to_mindmap", { space: mind.id, parent: root, nodes: [{ text: "分支" }] })).value).toMatchObject({ proposed: true, proposal: { places: 1 } });
    expect(live(m, mind.id)).toHaveLength(1);
    expect((await tool(m, "read_space", { space: mind.id })).value).toMatchObject({ proposed: true, root: { children: [{ text: "分支" }] } });

    const loops = m.services.spaces.create("循環", "loops");
    expect((await tool(m, "add_to_loopdiagram", { space: loops.id, variables: [{ text: "閱讀量" }] })).value.proposed).toBe(true);
    expect(live(m, loops.id).filter((e) => e.kind === "node")).toHaveLength(0);

    expect((await waiting(m)).map((p) => p.boardKind).sort()).toEqual(["loops", "mindmap"]);
    for (const p of await waiting(m)) expect((await owner(m, "POST", `/api/spaces/${p.scopeId}/ai/proposals/${p.id}/apply`)).status).toBe(200);
    expect(live(m, mind.id).map((e) => e.text)).toContain("分支");
    expect(live(m, loops.id).map((e) => e.text)).toContain("閱讀量");
  });

  it("are refused while another's proposal waits there, and take a version that is no more as a conflict", async () => {
    const m = await setup();
    const b = board(m);
    // the CLI proposed first: Claude's write is refused, and says why
    const o = m.services.outside.board(b.id)!;
    const d = new SpaceDraft(o.space, o.elements, o.revision);
    d.addCard("sticky", { text: "CLI 的", x: 0, y: 300 });
    expect((await cli(m, "PUT", `/api/spaces/${b.id}/elements`, d.batch())).status).toBe(202);
    const refused = await tool(m, "add_to_space", { space: b.id, items: [{ type: "sticky", text: "乙", x: 400, y: 0 }] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("另一份等使用者同意的提議");
    expect((await waiting(m)).map((p) => [p.source, p.places])).toEqual([["CLI", 1]]);
    // let go, Claude may propose; on a version it did not read it is a conflict
    const [p] = await waiting(m);
    expect((await owner(m, "POST", `/api/spaces/${b.id}/ai/proposals/${p!.id}/reject`)).status).toBe(200);
    const stale = await tool(m, "update_card", { space: b.id, id: b.sticky, version: 99, text: "x" });
    expect(stale.isError).toBe(true);
    expect(await waiting(m)).toEqual([]);
  });

  it("writes at once for an API token that says so, and proposes for one that does not", async () => {
    const m = await setup();
    const b = board(m);
    const direct = await tool(m, "add_to_space", { space: b.id, items: [{ type: "sticky", text: "乙", x: 400, y: 0 }] }, API_TOKEN, { "x-think-apply": "yes" });
    expect(direct.value.proposed).toBeUndefined();
    expect(live(m, b.id).map((e) => e.text).sort()).toEqual(["乙", "甲"]);
    const proposed = await tool(m, "add_to_space", { space: b.id, items: [{ type: "sticky", text: "丙", x: 800, y: 0 }] }, API_TOKEN);
    expect(proposed.value.proposed).toBe(true);
    expect((await waiting(m)).map((p) => p.source)).toEqual(["API token"]);
    // Claude's connection cannot say so
    const a = note(m);
    expect((await tool(m, "edit_article", { article: a.id, version: a.version, body: "x\n" }, m.claude, { "x-think-apply": "yes" })).value.proposed).toBe(true);
    expect(m.services.reading.getArticle(a.id)!.body).toBe("第一段\n\n第二段\n");
  });

  it("proposes nothing for a connection that may only read", async () => {
    const m = await setup();
    const { tokens } = await connect(m.app, { allowWrite: false });
    const a = note(m);
    expect((await tool(m, "edit_article", { article: a.id, version: a.version, body: "x\n" }, tokens.access_token)).isError).toBe(true);
    expect(await waiting(m)).toEqual([]);
  });
});

describe("the CLI's writes", () => {
  it("propose an article's new words (202), and write them with --yes", async () => {
    const m = await setup();
    const a = note(m);
    const res = await cli(m, "PATCH", `/api/articles/${a.id}`, { base: a.version, body: "CLI 改的\n" });
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ id: a.id, body: "CLI 改的\n", version: a.version, proposed: { places: 1 } });
    expect(m.services.reading.getArticle(a.id)!.body).toBe("第一段\n\n第二段\n");
    // read as proposed by the CLI; the site's own page reads the article as it is
    expect(await (await cli(m, "GET", `/api/articles/${a.id}`)).json()).toMatchObject({ body: "CLI 改的\n", proposed: true });
    expect((await (await owner(m, "GET", `/api/articles/${a.id}`)).json()).body).toBe("第一段\n\n第二段\n");
    expect((await waiting(m)).map((p) => p.source)).toEqual(["CLI"]);
    // a move is no edit: written as ever
    const moved = await cli(m, "PATCH", `/api/articles/${a.id}`, { sourceUrl: "https://example.com/a" });
    expect(moved.status).toBe(200);
    // --yes: no proposal asked for. Another's waits there, which this does not touch
    const direct = await cli(m, "PATCH", `/api/articles/${a.id}`, { base: a.version, body: "直接寫\n" }, true);
    expect(direct.status).toBe(200);
    expect(m.services.reading.getArticle(a.id)!.body).toBe("直接寫\n");
  });

  it("propose a board's save (202) on the board as proposed, and write it with --yes", async () => {
    const m = await setup();
    const b = board(m);
    const draft = async () => {
      const o = (await (await cli(m, "GET", `/api/spaces/${b.id}/elements`)).json()) as { space: any; elements: any[]; revision: number; proposed?: boolean };
      return { o, d: new SpaceDraft(o.space, o.elements, o.revision) };
    };
    const one = await draft();
    one.d.addCard("sticky", { text: "乙", x: 400, y: 0 });
    const res = await cli(m, "PUT", `/api/spaces/${b.id}/elements`, one.d.batch());
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ conflicts: [], proposed: { places: 1 } });
    expect(live(m, b.id).map((e) => e.text)).toEqual(["甲"]);
    // the next read is the board as proposed, and the next save adds to the same proposal
    const two = await draft();
    expect(two.o.proposed).toBe(true);
    expect(two.o.elements.map((e) => e.text).sort()).toEqual(["乙", "甲"]);
    two.d.update(b.sticky, { text: "甲改" });
    expect(await (await cli(m, "PUT", `/api/spaces/${b.id}/elements`, two.d.batch())).json()).toMatchObject({ proposed: { places: 2 } });
    expect((await waiting(m)).map((p) => [p.source, p.places])).toEqual([["CLI", 2]]);
    // --yes writes at once (refused by nothing here: it does not go through the proposal)
    const o = m.services.canvas.open("owner", b.id)!;
    const d = new SpaceDraft(o.space, o.elements, o.revision);
    d.addCard("sticky", { text: "丙", x: 800, y: 0 });
    expect((await cli(m, "PUT", `/api/spaces/${b.id}/elements`, d.batch(), true)).status).toBe(200);
    expect(live(m, b.id).map((e) => e.text).sort()).toEqual(["丙", "甲"]);
  });

  it("are refused (409) while another's proposal waits there", async () => {
    const m = await setup();
    const a = note(m);
    await tool(m, "edit_article", { article: a.id, version: a.version, body: "Claude 的\n" });
    const res = await cli(m, "PATCH", `/api/articles/${a.id}`, { base: a.version, body: "CLI 的\n" });
    expect([res.status, await res.json()]).toEqual([409, { error: "proposal_waiting" }]);
  });
});

describe("the proposals that wait", () => {
  it("are the owner's alone to list", async () => {
    const m = await setup();
    const a = note(m);
    await tool(m, "edit_article", { article: a.id, version: a.version, body: "x\n" });
    const visitor = await m.app.request("/api/proposals");
    expect([visitor.status, await visitor.json()]).toEqual([401, { error: "unauthorized" }]);
    // a deleted article's is not listed
    m.services.reading.deleteArticle(a.id);
    expect(await waiting(m)).toEqual([]);
  });
});
