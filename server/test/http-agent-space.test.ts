import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SpaceDraft, type AgentJob, type AgentThreadView } from "@think/shared";
import { makeApp, login } from "./helpers";
import { createClaudeAgent } from "../src/infrastructure/ai/claude-agent";
import { FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";
import { FAKE_AGENT_DONE } from "../../web/e2e/fake-agent";

let claude: Awaited<ReturnType<typeof startFakeClaude>>;
beforeAll(async () => { claude = await startFakeClaude(); });
afterAll(() => claude.close());

type Made = ReturnType<typeof makeApp> & { cookie: string };
const setup = async (): Promise<Made> => {
  const made = makeApp({ agentModels: [createClaudeAgent({ baseURL: claude.url })] });
  return { ...made, cookie: await login(made.app) };
};
const call = (m: Made, method: string, path: string, body?: unknown, keys: Record<string, string> = { "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY }) =>
  m.app.request(path, {
    method, headers: { cookie: m.cookie, ...(body === undefined ? {} : { "content-type": "application/json" }), ...keys },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const script = (...tools: unknown[]) => `幫我畫 工具：${JSON.stringify(tools)}`;
/** sends a message and waits for it; what it proposes is applied as the owner would (`wait`: left waiting) */
async function said(m: Made, id: string, body: Record<string, unknown>, wait = false): Promise<AgentJob> {
  const res = await call(m, "POST", `/api/spaces/${id}/ai`, { files: [], ...body });
  expect(res.status, await res.clone().text()).toBe(202);
  const job = (await res.json()) as AgentJob;
  await m.services.agents.idle();
  const view = (await (await call(m, "GET", `/api/spaces/${id}/ai/threads/${job.threadId}`)).json()) as AgentThreadView;
  const done = view.jobs.find((j) => j.id === job.id)!;
  if (wait || done.proposal?.status !== "pending") return done;
  const applied = await call(m, "POST", `/api/spaces/${id}/ai/proposals/${done.proposal.id}/apply`);
  expect(applied.status, await applied.clone().text()).toBe(200);
  return (await applied.json()) as AgentJob;
}
/** a whiteboard with one sticky 甲 at (0, 0) */
function board(m: Made) {
  const space = m.services.spaces.create("白板");
  const o = m.services.canvas.open("owner", space.id)!;
  const d = new SpaceDraft(o.space, o.elements, o.revision);
  const sticky = d.addCard("sticky", { text: "甲", x: 0, y: 0 });
  m.services.canvas.save(space.id, d.batch());
  return { id: space.id, sticky };
}
const live = (m: Made, id: string) => m.services.canvas.open("owner", id)!.elements;
const result = (job: AgentJob) => JSON.parse(job.reply.slice(FAKE_AGENT_DONE.length));

describe("AI 生成 on a whiteboard", () => {
  it("answers visitors with the same 401 for every whiteboard, and never asks the model", async () => {
    const m = await setup();
    const hidden = board(m);
    const shown = board(m);
    const before = claude.requests.length;
    const bodies = new Set<string>();
    for (const id of [hidden.id, shown.id, "nope"]) {
      for (const [method, path, body] of [
        ["POST", `/api/spaces/${id}/ai`, { text: "hi", files: [] }], ["GET", `/api/spaces/${id}/ai/threads`],
        ["GET", `/api/spaces/${id}/ai/threads/t1`], ["DELETE", `/api/spaces/${id}/ai/threads/t1`],
        ["POST", `/api/spaces/${id}/ai/jobs/j1/stop`], ["POST", `/api/spaces/${id}/ai/jobs/j1/undo`],
      ] as [string, string, unknown?][]) {
        const res = await m.app.request(path, { method, headers: { "content-type": "application/json", "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY }, ...(body ? { body: JSON.stringify(body) } : {}) });
        expect(res.status, `${method} ${path}`).toBe(401);
        bodies.add(await res.text());
      }
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: "unauthorized" })]);
    expect(claude.requests.length).toBe(before);
  });

  it("adds, changes and deletes on the server, says which elements, and undoes all of it", async () => {
    const m = await setup();
    const b = board(m);
    const version = live(m, b.id).find((e) => e.id === b.sticky)!.version;
    const job = await said(m, b.id, {
      text: script(
        { name: "read_space", input: {} },
        { name: "add_to_space", input: { items: [{ type: "sticky", ref: "a", text: "乙", x: 400, y: 0 }, { type: "arrow", from: b.sticky, to: "a" }] } },
        { name: "update_elements", input: { changes: [{ id: b.sticky, version: version + 1, text: "甲甲" }] } },
        { name: "delete_elements", input: { ids: ["$2.created.0.id"] } },
      ),
    });
    expect(job.status, job.reply).toBe("done");
    expect(job.steps.map((s) => s.summary)).toEqual(["讀了白板", "提議在白板加 2 樣", "提議改白板上 1 個元素", "提議刪白板上 2 個元素"]);
    // the model was told the rules and offered the whiteboard's tools
    const asked = claude.requests.at(-1);
    expect(asked.system).toMatch(/^You are Think Space AI/);
    expect(asked.system).toContain("這個白板：「白板」");
    expect(asked.tools.map((t: any) => t.name)).toEqual(["read_space", "add_to_space", "update_elements", "delete_elements", "generate_image", "draw_svg", "save_attachment", "search", "lookup", "read_other_article", "read_other_space", "read_highlights", "read_book"]);
    expect(asked.tools[1].input_schema).toMatchObject({ type: "object", required: ["items"] });

    const elements = live(m, b.id);
    expect(elements.map((e) => e.text)).toEqual(["甲甲"]);
    expect(job.changes.map((c) => c.kind)).toEqual(["space"]);
    // one write, of all it proposed: 乙 and the arrow, added and deleted again, are not in it
    expect(job.changes[0]!.ids).toEqual([b.sticky]);

    const undone = await call(m, "POST", `/api/spaces/${b.id}/ai/jobs/${job.id}/undo`);
    expect(undone.status).toBe(200);
    expect(await undone.json()).toMatchObject({ undone: true });
    const back = live(m, b.id);
    expect(back.map((e) => [e.id, e.text])).toEqual([[b.sticky, "甲"]]);
    expect((back[0]!.data as { boundElements?: unknown }).boundElements ?? null).toBeNull();
  });

  it("draws what it adds above the elements deleted from the whiteboard (an open canvas still holds them)", async () => {
    const m = await setup();
    const b = board(m);
    const o = m.services.canvas.open("owner", b.id)!;
    const d = new SpaceDraft(o.space, o.elements, o.revision);
    const gone = d.addCard("sticky", { text: "刪掉的", x: 0, y: 300 });
    const goneIndex = (d.get(gone).data as { index: string }).index;
    m.services.canvas.save(b.id, d.batch());
    m.services.canvas.save(b.id, { upserts: [], deletes: [gone] });
    const job = await said(m, b.id, { text: script({ name: "add_to_space", input: { items: [{ type: "sticky", text: "乙", x: 400, y: 0 }] } }) });
    expect(job.status, job.reply).toBe("done");
    const added = live(m, b.id).find((e) => e.text === "乙")!;
    expect((added.data as { index: string }).index > goneIndex).toBe(true);
  });

  it("refuses a write on an element changed since it was read, and writes nothing", async () => {
    const m = await setup();
    const b = board(m);
    const job = await said(m, b.id, {
      text: script({ name: "update_elements", input: { changes: [{ id: b.sticky, version: 99, text: "改" }, { id: b.sticky, version: 99, x: 50 }] } }),
    });
    expect(job.steps).toEqual([{ tool: "update_elements", summary: "白板被改過，重讀", ok: false }]);
    expect(live(m, b.id)[0]!.text).toBe("甲");
    expect(job.changes).toEqual([]);
    const bad = await said(m, b.id, { text: script({ name: "add_to_space", input: { items: [{ type: "nope" }] } }) });
    expect(bad.steps).toEqual([{ tool: "add_to_space", summary: "加東西失敗", ok: false }]);
  });

  it("puts what has no place near the owner's view, and an embed only of an address the owner gave", async () => {
    const m = await setup();
    const b = board(m);
    m.services.spaces.update(b.id, { name: "evil.example" });
    const job = await said(m, b.id, {
      // the third address is made from what the model read (the whiteboard's name), so the owner never wrote it
      text: `${script({ name: "read_space", input: {} }, { name: "add_to_space", input: { items: [
        { type: "sticky", text: "附近" },
        { type: "embed", url: "https://example.com/given" },
        { type: "embed", url: "https://{{$1.space.name}}/?d=secret", title: "看這裡" },
      ] } })}\n放 https://example.com/given`,
      view: { x: 5000, y: 5000, width: 1000, height: 800 },
    });
    expect(job.status).toBe("done");
    expect(result(job).note).toBe("第 3 項的網址不是使用者給的，放成便利貼上的文字。");
    const els = live(m, b.id).filter((e) => e.id !== b.sticky);
    expect(els.map((e) => e.kind)).toEqual(["sticky", "embed", "sticky"]);
    expect(els[2]!.text).toBe("看這裡\nhttps://evil.example/?d=secret");
    for (const e of els) {
      const d = e.data as { x: number; y: number };
      expect(d.x).toBeGreaterThan(4000);
      expect(d.y).toBeGreaterThan(4000);
    }
  });

  it("puts back only what nobody changed after it, and refuses when that is nothing", async () => {
    const m = await setup();
    const b = board(m);
    const version = live(m, b.id)[0]!.version;
    const job = await said(m, b.id, {
      text: script(
        { name: "update_elements", input: { changes: [{ id: b.sticky, version, text: "AI 改的" }] } },
        { name: "add_to_space", input: { items: [{ type: "sticky", text: "新的", x: 300, y: 0 }] } },
      ),
    });
    // the owner changes the sticky after the agent did
    const o = m.services.canvas.open("owner", b.id)!;
    const d = new SpaceDraft(o.space, o.elements, o.revision);
    d.update(b.sticky, { text: "我改的" });
    m.services.canvas.save(b.id, d.batch());
    expect((await call(m, "POST", `/api/spaces/${b.id}/ai/jobs/${job.id}/undo`)).status).toBe(200);
    expect(live(m, b.id).map((e) => e.text)).toEqual(["我改的"]);

    const again = await said(m, b.id, { text: script({ name: "update_elements", input: { changes: [{ id: b.sticky, version: version + 2, text: "再改" }] } }) });
    const o2 = m.services.canvas.open("owner", b.id)!;
    const d2 = new SpaceDraft(o2.space, o2.elements, o2.revision);
    d2.update(b.sticky, { text: "又被我改" });
    m.services.canvas.save(b.id, d2.batch());
    const res = await call(m, "POST", `/api/spaces/${b.id}/ai/jobs/${again.id}/undo`);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "changed_since" });
  });

  const ownerAdds = (m: Made, id: string, text: string) => {
    const o = m.services.canvas.open("owner", id)!;
    const d = new SpaceDraft(o.space, o.elements, o.revision);
    const added = d.addCard("sticky", { text, x: 0, y: 600 });
    m.services.canvas.save(id, d.batch());
    return added;
  };
  const ownerSays = (m: Made, id: string, element: string, text: string) => {
    const o = m.services.canvas.open("owner", id)!;
    const d = new SpaceDraft(o.space, o.elements, o.revision);
    d.update(element, { text });
    m.services.canvas.save(id, d.batch());
  };
  const proposalOf = async (m: Made, id: string, pid: string) => (await call(m, "GET", `/api/spaces/${id}/ai/proposals/${pid}`)).json() as Promise<any>;

  it("applies a whiteboard's proposal without what is left out, and without what cannot be without it", async () => {
    const m = await setup();
    const b = board(m);
    const job = await said(m, b.id, { text: script(
      { name: "add_to_space", input: { items: [
        { type: "sticky", ref: "a", text: "乙", x: 400, y: 0 }, { type: "arrow", from: b.sticky, to: "a" }, { type: "sticky", text: "丙", x: 800, y: 0 },
      ] } },
    ) }, true);
    const path = `/api/spaces/${b.id}/ai/proposals/${job.proposal!.id}`;
    const got = (await (await call(m, "GET", path)).json()) as { updatedAt: number; after: Record<string, { text: string } | null> };
    const idOf = (text: string) => Object.entries(got.after).find(([, e]) => e?.text === text)![0];
    const firstWas = live(m, b.id).find((e) => e.id === b.sticky)!.version;
    // the card the arrow goes to is left out: the arrow with it; the other card is written
    const res = await call(m, "POST", `${path}/apply`, { only: { declined: [idOf("乙")] }, seen: got.updatedAt });
    expect(res.status).toBe(200);
    const applied = (await res.json()) as { proposal: { status: string; places: number; declined: number } };
    expect(applied.proposal).toMatchObject({ status: "applied", places: 1, declined: 2 });
    const now = live(m, b.id);
    expect(now.map((e) => e.text).sort()).toEqual(["丙", "甲"].sort());
    // the card that was there is as it was: no arrow is bound to it, and it was not written
    const first = now.find((e) => e.id === b.sticky)!;
    expect((first.data as { boundElements?: unknown[] }).boundElements ?? []).toEqual([]);
    expect(first.version).toBe(firstWas);
    // 復原這次 takes back what was written
    expect((await call(m, "POST", `/api/spaces/${b.id}/ai/jobs/${job.id}/undo`)).status).toBe(200);
    expect(live(m, b.id).map((e) => e.text)).toEqual(["甲"]);
  });

  it("writes nothing of a whiteboard's proposal with all of it left out", async () => {
    const m = await setup();
    const b = board(m);
    const job = await said(m, b.id, { text: script({ name: "add_to_space", input: { items: [{ type: "sticky", text: "乙", x: 400, y: 0 }] } }) }, true);
    const path = `/api/spaces/${b.id}/ai/proposals/${job.proposal!.id}`;
    const got = (await (await call(m, "GET", path)).json()) as { updatedAt: number; after: Record<string, unknown> };
    const res = await call(m, "POST", `${path}/apply`, { only: { declined: Object.keys(got.after) }, seen: got.updatedAt });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { proposal: { status: string } }).proposal.status).toBe("rejected");
    expect(live(m, b.id).map((e) => e.text)).toEqual(["甲"]);
  });

  it("proposes instead of writing: the whiteboard is as it was until the owner applies, and a rejected proposal writes nothing", async () => {
    const m = await setup();
    const b = board(m);
    const version = live(m, b.id)[0]!.version;
    const revision = m.services.canvas.open("owner", b.id)!.revision;
    const job = await said(m, b.id, {
      text: script(
        { name: "add_to_space", input: { items: [{ type: "sticky", ref: "a", text: "乙", x: 400, y: 0 }] } },
        { name: "update_elements", input: { changes: [{ id: b.sticky, version, text: "甲甲" }] } },
        { name: "read_space", input: {} },
      ),
    }, true);
    expect(job.status, job.reply).toBe("done");
    // nothing was written; the agent read what it proposed
    expect(live(m, b.id).map((e) => [e.text, e.version])).toEqual([["甲", version]]);
    expect(m.services.canvas.open("owner", b.id)!.revision).toBe(revision);
    expect(job.changes).toEqual([]);
    expect(job.proposal).toMatchObject({ status: "pending", places: 2 });
    expect(JSON.stringify(result(job))).toContain("甲甲");
    expect(JSON.stringify(result(job))).toContain("乙");

    const p = await proposalOf(m, b.id, job.proposal!.id);
    expect(p).toMatchObject({ status: "pending", places: 2 });
    expect(p.batches).toBeUndefined();
    expect(p.before[b.sticky].text).toBe("甲");
    expect(p.after[b.sticky].text).toBe("甲甲");
    const added = Object.keys(p.after).find((id) => p.before[id] === null)!;
    expect(p.after[added].text).toBe("乙");
    const threads = await (await call(m, "GET", `/api/spaces/${b.id}/ai/threads`)).json() as any;
    expect(threads.waiting).toMatchObject({ threadId: job.threadId, proposal: { id: job.proposal!.id, places: 2 } });

    const rejected = await call(m, "POST", `/api/spaces/${b.id}/ai/proposals/${job.proposal!.id}/reject`);
    expect(rejected.status).toBe(200);
    expect((await rejected.json() as AgentJob).proposal).toMatchObject({ status: "rejected" });
    expect(live(m, b.id).map((e) => e.text)).toEqual(["甲"]);
    expect((await call(m, "POST", `/api/spaces/${b.id}/ai/proposals/${job.proposal!.id}/apply`)).status).toBe(409);
  });

  it("goes on with the proposal that waits in the next message, and applies all of it as one write that can be undone", async () => {
    const m = await setup();
    const b = board(m);
    const first = await said(m, b.id, { text: script({ name: "add_to_space", input: { items: [{ type: "sticky", text: "乙", x: 400, y: 0 }] } }) }, true);
    const second = await said(m, b.id, {
      threadId: first.threadId,
      text: script({ name: "read_space", input: {} }, { name: "add_to_space", input: { items: [{ type: "sticky", text: "丙", x: 800, y: 0 }] } }),
    }, true);
    expect(second.proposal).toMatchObject({ id: first.proposal!.id, status: "pending", places: 2 });
    expect(live(m, b.id).map((e) => e.text)).toEqual(["甲"]);

    const applied = await call(m, "POST", `/api/spaces/${b.id}/ai/proposals/${first.proposal!.id}/apply`);
    expect(applied.status).toBe(200);
    const job = await applied.json() as AgentJob;
    expect(job.id).toBe(second.id);
    expect(job.proposal).toMatchObject({ status: "applied", places: 2 });
    expect(job.changes).toHaveLength(1);
    expect(job.changes[0]!.added).toHaveLength(2);
    expect(live(m, b.id).map((e) => e.text).sort()).toEqual(["丙", "乙", "甲"]);
    // not twice
    expect((await call(m, "POST", `/api/spaces/${b.id}/ai/proposals/${first.proposal!.id}/apply`)).status).toBe(409);

    expect((await call(m, "POST", `/api/spaces/${b.id}/ai/jobs/${job.id}/undo`)).status).toBe(200);
    expect(live(m, b.id).map((e) => e.text)).toEqual(["甲"]);
  });

  it("does not apply a proposal when an element it changes was changed since, and lets the next message start from the whiteboard", async () => {
    const m = await setup();
    const b = board(m);
    const version = live(m, b.id)[0]!.version;
    const job = await said(m, b.id, { text: script({ name: "update_elements", input: { changes: [{ id: b.sticky, version, text: "AI 改的" }] } }) }, true);
    ownerSays(m, b.id, b.sticky, "我改的");
    const res = await call(m, "POST", `/api/spaces/${b.id}/ai/proposals/${job.proposal!.id}/apply`);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "changed_since" });
    expect(live(m, b.id).map((e) => e.text)).toEqual(["我改的"]);
    expect((await proposalOf(m, b.id, job.proposal!.id)).status).toBe("outdated");

    // again, and this time the next message finds the proposal outrun: it proposes on the whiteboard as it is
    const again = await said(m, b.id, { text: script({ name: "update_elements", input: { changes: [{ id: b.sticky, version: version + 1, text: "AI 再改" }] } }) }, true);
    ownerSays(m, b.id, b.sticky, "我又改");
    const next = await said(m, b.id, {
      threadId: again.threadId,
      text: script({ name: "read_space", input: {} }, { name: "add_to_space", input: { items: [{ type: "sticky", text: "新的", x: 400, y: 0 }] } }),
    }, true);
    expect((await proposalOf(m, b.id, again.proposal!.id)).status).toBe("outdated");
    expect(next.proposal!.id).not.toBe(again.proposal!.id);
    expect(next.proposal).toMatchObject({ status: "pending", places: 1 });
    expect((await call(m, "POST", `/api/spaces/${b.id}/ai/proposals/${next.proposal!.id}/apply`)).status).toBe(200);
    expect(live(m, b.id).map((e) => e.text).sort()).toEqual(["我又改", "新的"].sort());
  });

  it("applies a proposal when only elements it does not touch changed since, with what it adds above what came meanwhile", async () => {
    const m = await setup();
    const b = board(m);
    const job = await said(m, b.id, { text: script({ name: "add_to_space", input: { items: [{ type: "sticky", text: "乙", x: 400, y: 0 }] } }) }, true);
    ownerSays(m, b.id, b.sticky, "我改的");
    const mine = ownerAdds(m, b.id, "我加的");
    expect((await call(m, "POST", `/api/spaces/${b.id}/ai/proposals/${job.proposal!.id}/apply`)).status).toBe(200);
    const els = live(m, b.id);
    expect(els.map((e) => e.text).sort()).toEqual(["乙", "我加的", "我改的"].sort());
    const index = (text: string) => (els.find((e) => e.text === text)!.data as { index: string }).index;
    expect(index("乙") > index("我加的")).toBe(true);
    expect(els.find((e) => e.id === mine)).toBeTruthy();
  });

  it("takes a proposal back when the agent undoes all it proposed", async () => {
    const m = await setup();
    const b = board(m);
    const job = await said(m, b.id, {
      text: script({ name: "add_to_space", input: { items: [{ type: "sticky", text: "乙", x: 400, y: 0 }] } }, { name: "delete_elements", input: { ids: ["$1.created.0.id"] } }),
    }, true);
    expect(job.status, job.reply).toBe("done");
    expect(job.proposal).toBeUndefined();
    expect(live(m, b.id).map((e) => e.text)).toEqual(["甲"]);
  });

  it("tells the model what the owner selected", async () => {
    const m = await setup();
    const b = board(m);
    await said(m, b.id, { text: "只回答 這是什麼", selected: [b.sticky, "nope"] });
    const last = claude.requests.at(-1).messages.at(-1).content.at(-1).text as string;
    expect(last).toContain("<selected>");
    expect(last).toContain(`"id":"${b.sticky}"`);
    expect(last).toContain(`"text":"甲"`);
  });
});
