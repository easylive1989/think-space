import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MindDraft, mindOutline, mindTree, type AgentJob, type AgentThreadView, type MindNode, type MindNodeData } from "@think/shared";
import { makeApp, login } from "./helpers";
import { createClaudeAgent } from "../src/infrastructure/ai/claude-agent";
import { FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";
import { FAKE_AGENT_DONE } from "../../web/e2e/fake-agent";

let claude: Awaited<ReturnType<typeof startFakeClaude>>;
beforeAll(async () => { claude = await startFakeClaude({ waitMs: 500 }); });
afterAll(() => claude.close());

type Made = ReturnType<typeof makeApp> & { cookie: string };
const setup = async (): Promise<Made> => {
  const made = makeApp({ agentModels: [createClaudeAgent({ baseURL: claude.url })] });
  return { ...made, cookie: await login(made.app) };
};
const call = (m: Made, method: string, path: string, body?: unknown) =>
  m.app.request(path, {
    method, headers: { cookie: m.cookie, ...(body === undefined ? {} : { "content-type": "application/json" }), "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const script = (...tools: unknown[]) => `幫我整理 工具：${JSON.stringify(tools)}`;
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
const live = (m: Made, id: string) => m.services.canvas.open(id)!.elements;
/** the map on the server as an indented outline */
const outline = (m: Made, id: string) =>
  mindOutline(mindTree(live(m, id).map((e) => ({ id: e.id, text: e.text, data: e.data as MindNodeData }) as MindNode))!);
const result = (job: AgentJob) => JSON.parse(job.reply.slice(FAKE_AGENT_DONE.length));
const versionOf = (m: Made, map: string, id: string) => live(m, map).find((e) => e.id === id)!.version;

/** 讀書 ─ 甲 ─ 甲一 ; 讀書 ─ 乙 */
function mindMap(m: Made) {
  const space = m.services.spaces.create("讀書", "mindmap");
  const o = m.services.canvas.open(space.id)!;
  const d = new MindDraft(o.elements);
  const root = o.elements[0]!.id;
  const [a, b] = d.add(root, [{ text: "甲", children: [{ text: "甲一" }] }, { text: "乙" }]) as [string, string];
  m.services.canvas.save(space.id, d.batch());
  const a1 = live(m, space.id).find((e) => e.text === "甲一")!.id;
  return { id: space.id, root, a, b, a1 };
}

/** the owner changes a node meanwhile */
function ownerSays(m: Made, map: string, id: string, text: string) {
  const d = new MindDraft(live(m, map));
  d.update(id, versionOf(m, map, id), { text });
  m.services.canvas.save(map, d.batch());
}

describe("AI 生成 on a mind map", () => {
  it("answers visitors with the same 401 for every mind map, and never asks the model", async () => {
    const m = await setup();
    const hidden = mindMap(m);
    const shown = mindMap(m);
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

  it("reads the tree, adds a branch, changes, moves, colours and deletes nodes on the server, and undoes all of it", async () => {
    const m = await setup();
    const map = mindMap(m);
    const was = outline(m, map.id);
    const job = await said(m, map.id, {
      text: script(
        { name: "read_mindmap", input: {} },
        { name: "add_nodes", input: { parent: map.b, nodes: [{ text: "乙一", ref: "x", children: [{ text: "乙一一" }, { text: "乙一二" }] }] } },
        { name: "update_nodes", input: { changes: [
          { id: map.a, version: "$1.root.children.0.version", text: "甲甲", color: "red" },
          { id: map.a1, version: "$1.root.children.0.children.0.version", parent: map.b, after: null },
        ] } },
        { name: "delete_nodes", input: { ids: ["$2.created.1.id"] } },
      ),
    });
    expect(job.status, job.reply).toBe("done");
    expect(job.steps.map((s) => s.summary)).toEqual(["讀了心智圖", "提議加 3 個節點", "提議改 2 個節點", "提議刪 1 個節點"]);
    // the model was told the rules and offered the mind map's tools, without the free board's or images
    const asked = claude.requests.at(-1);
    expect(asked.system).toMatch(/^You are Think Space AI/);
    expect(asked.system).toContain("心智圖");
    expect(asked.system).toContain("這張心智圖：「讀書」");
    expect(asked.tools.map((t: any) => t.name)).toEqual(["read_mindmap", "add_nodes", "update_nodes", "delete_nodes", "search", "lookup", "read_other_article", "read_other_space", "read_highlights", "read_book"]);
    expect(asked.tools[1].input_schema).toMatchObject({ type: "object", required: ["parent", "nodes"] });

    expect(outline(m, map.id)).toBe("- 讀書\n  - 甲甲\n  - 乙\n    - 甲一\n    - 乙一\n      - 乙一二\n");
    const a = live(m, map.id).find((e) => e.id === map.a)!;
    expect((a.data as MindNodeData).color).toBe("red");
    expect(job.changes.map((c) => c.kind)).toEqual(["space"]);
    // one write, of all it proposed: which of them it added (an open map selects those)
    expect(job.changes[0]!.ids).toHaveLength(4);
    expect(job.changes[0]!.added).toHaveLength(2);

    const undone = await call(m, "POST", `/api/spaces/${map.id}/ai/jobs/${job.id}/undo`);
    expect(undone.status).toBe(200);
    expect(outline(m, map.id)).toBe(was);
    expect((live(m, map.id).find((e) => e.id === map.a)!.data as MindNodeData).color).toBeUndefined();
  });

  it("refuses a write on a node changed since it was read, or one it cannot do, and writes nothing", async () => {
    const m = await setup();
    const map = mindMap(m);
    const was = outline(m, map.id);
    const job = await said(m, map.id, {
      text: script({ name: "update_nodes", input: { changes: [{ id: map.b, version: 1, text: "改" }, { id: map.a, version: 99, text: "也改" }] } }),
    });
    expect(job.steps).toEqual([{ tool: "update_nodes", summary: "心智圖被改過，重讀", ok: false }]);
    expect(job.changes).toEqual([]);
    const bad = await said(m, map.id, {
      text: script(
        { name: "delete_nodes", input: { ids: [map.root] } },
        { name: "update_nodes", input: { changes: [{ id: map.a1, version: 1, color: "red" }] } },
        { name: "add_nodes", input: { parent: map.a, nodes: [{ text: "" }] } },
      ),
    });
    expect(bad.steps.map((s) => [s.summary, s.ok])).toEqual([["改心智圖失敗", false], ["改心智圖失敗", false], ["加節點失敗", false]]);
    expect(outline(m, map.id)).toBe(was);
  });

  it("deletes nothing the owner changed after the agent read it", async () => {
    const m = await setup();
    const map = mindMap(m);
    const res = await call(m, "POST", `/api/spaces/${map.id}/ai`, {
      files: [], text: `等一下 ${script({ name: "read_mindmap", input: {} }, { name: "delete_nodes", input: { ids: [map.b] } })}`,
    });
    const started = (await res.json()) as AgentJob;
    const steps = async () => ((await (await call(m, "GET", `/api/spaces/${map.id}/ai/threads/${started.threadId}`)).json()) as AgentThreadView).jobs[0]!.steps;
    // (the fake waits before its second step: the owner changes 乙 meanwhile)
    for (let i = 0; i < 200 && (await steps()).length === 0; i++) await new Promise((r) => setTimeout(r, 25));
    ownerSays(m, map.id, map.b, "我改的乙");
    await m.services.agents.idle();
    expect(await steps()).toEqual([{ tool: "read_mindmap", summary: "讀了心智圖", ok: true }, { tool: "delete_nodes", summary: "心智圖被改過，重讀", ok: false }]);
    expect(outline(m, map.id)).toContain("我改的乙");
  }, 20_000);

  it("deletes no node the owner put under the branch after the agent read it", async () => {
    const m = await setup();
    const map = mindMap(m);
    const res = await call(m, "POST", `/api/spaces/${map.id}/ai`, {
      files: [], text: `等一下 ${script({ name: "read_mindmap", input: {} }, { name: "delete_nodes", input: { ids: [map.a] } })}`,
    });
    const started = (await res.json()) as AgentJob;
    const steps = async () => ((await (await call(m, "GET", `/api/spaces/${map.id}/ai/threads/${started.threadId}`)).json()) as AgentThreadView).jobs[0]!.steps;
    for (let i = 0; i < 200 && (await steps()).length === 0; i++) await new Promise((r) => setTimeout(r, 25));
    // the owner adds under 甲 meanwhile: the agent never saw it
    const d = new MindDraft(live(m, map.id));
    d.add(map.a, [{ text: "我加的" }]);
    m.services.canvas.save(map.id, d.batch());
    await m.services.agents.idle();
    expect((await steps())[1]).toEqual({ tool: "delete_nodes", summary: "心智圖被改過，重讀", ok: false });
    expect(outline(m, map.id)).toBe("- 讀書\n  - 甲\n    - 甲一\n    - 我加的\n  - 乙\n");
  }, 20_000);

  it("proposes instead of writing: the map is as it was until the owner applies, and the agent reads what it proposed", async () => {
    const m = await setup();
    const map = mindMap(m);
    const was = outline(m, map.id);
    const first = await said(m, map.id, { text: script({ name: "add_nodes", input: { parent: map.b, nodes: [{ text: "乙一" }] } }) }, true);
    expect(first.proposal).toMatchObject({ status: "pending", places: 1 });
    expect(first.changes).toEqual([]);
    expect(outline(m, map.id)).toBe(was);
    // the next message reads the map as proposed and goes on with the same proposal
    const second = await said(m, map.id, {
      threadId: first.threadId,
      text: script({ name: "read_mindmap", input: {} }, { name: "update_nodes", input: { changes: [{ id: map.a, version: "$1.root.children.0.version", text: "甲甲" }] } }, { name: "read_mindmap", input: {} }),
    }, true);
    expect(second.proposal).toMatchObject({ id: first.proposal!.id, status: "pending", places: 2 });
    expect(JSON.stringify(result(second))).toContain("乙一");
    expect(JSON.stringify(result(second))).toContain("甲甲");
    expect(outline(m, map.id)).toBe(was);
    const p = await (await call(m, "GET", `/api/spaces/${map.id}/ai/proposals/${first.proposal!.id}`)).json() as any;
    expect(p.batches).toBeUndefined();
    expect(p.after[map.a].text).toBe("甲甲");

    // a node it does not touch changed meanwhile: it still applies, as one write
    ownerSays(m, map.id, map.a1, "我改的");
    const applied = await call(m, "POST", `/api/spaces/${map.id}/ai/proposals/${first.proposal!.id}/apply`);
    expect(applied.status).toBe(200);
    const job = await applied.json() as AgentJob;
    expect(job.changes).toHaveLength(1);
    expect(job.changes[0]!.added).toHaveLength(1);
    expect(outline(m, map.id)).toBe("- 讀書\n  - 甲甲\n    - 我改的\n  - 乙\n    - 乙一\n");
    expect((await call(m, "POST", `/api/spaces/${map.id}/ai/jobs/${job.id}/undo`)).status).toBe(200);
    expect(outline(m, map.id)).toBe("- 讀書\n  - 甲\n    - 我改的\n  - 乙\n");
  });

  it("applied without one of its moves, never leaves nodes going round in a ring", async () => {
    const m = await setup();
    const map = mindMap(m);
    // 讀書 ─ 甲 ─ 甲一 ─ 深; proposed: 深 under 讀書, 甲 under 深 (甲一 is not touched)
    const d = new MindDraft(live(m, map.id));
    const [deep] = d.add(map.a1, [{ text: "深" }]) as [string];
    m.services.canvas.save(map.id, d.batch());
    const was = outline(m, map.id);
    const job = await said(m, map.id, { text: script(
      { name: "read_mindmap", input: {} },
      { name: "update_nodes", input: { changes: [{ id: deep, version: versionOf(m, map.id, deep), parent: map.root, after: null }] } },
      { name: "update_nodes", input: { changes: [{ id: map.a, version: versionOf(m, map.id, map.a), parent: deep, after: null }] } },
    ) }, true);
    const path = `/api/spaces/${map.id}/ai/proposals/${job.proposal!.id}`;
    const got = (await (await call(m, "GET", path)).json()) as { updatedAt: number; after: Record<string, unknown> };
    expect(Object.keys(got.after).sort()).toEqual([deep, map.a].sort());
    const res = await call(m, "POST", `${path}/apply`, { only: { declined: [deep] }, seen: got.updatedAt });
    expect(res.status).toBe(200);
    // 甲 cannot go under 深 while 深 is under it: nothing is left to write, and the map is as it was
    expect(((await res.json()) as { proposal: { status: string } }).proposal.status).toBe("rejected");
    expect(outline(m, map.id)).toBe(was);
    expect((live(m, map.id).find((e) => e.id === map.a)!.data as MindNodeData).parent).toBe(map.root);
  });

  it("does not apply a proposal on a node changed since, and writes nothing when it is rejected", async () => {
    const m = await setup();
    const map = mindMap(m);
    const job = await said(m, map.id, { text: script({ name: "update_nodes", input: { changes: [{ id: map.a, version: versionOf(m, map.id, map.a), text: "AI 改的" }] } }) }, true);
    ownerSays(m, map.id, map.a, "我改的");
    const res = await call(m, "POST", `/api/spaces/${map.id}/ai/proposals/${job.proposal!.id}/apply`);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "changed_since" });
    expect(outline(m, map.id)).toContain("我改的");

    const next = await said(m, map.id, { text: script({ name: "add_nodes", input: { parent: map.b, nodes: [{ text: "乙一" }] } }) }, true);
    expect(next.proposal!.id).not.toBe(job.proposal!.id);
    const was = outline(m, map.id);
    const rejected = await call(m, "POST", `/api/spaces/${map.id}/ai/proposals/${next.proposal!.id}/reject`);
    expect(rejected.status).toBe(200);
    expect((await rejected.json() as AgentJob).proposal).toMatchObject({ status: "rejected" });
    expect(outline(m, map.id)).toBe(was);
  });

  it("undoes a regrouping whole: the node it added goes, what it moved under it comes back", async () => {
    const m = await setup();
    const map = mindMap(m);
    const job = await said(m, map.id, { text: script(
      { name: "add_nodes", input: { parent: map.root, nodes: [{ text: "新分類" }] } },
      { name: "update_nodes", input: { changes: [{ id: map.b, version: versionOf(m, map.id, map.b), parent: "$1.created.0.id" }] } },
    ) });
    expect(job.status, job.reply).toBe("done");
    expect(outline(m, map.id)).toBe("- 讀書\n  - 甲\n    - 甲一\n  - 新分類\n    - 乙\n");
    expect((await call(m, "POST", `/api/spaces/${map.id}/ai/jobs/${job.id}/undo`)).status).toBe(200);
    expect(outline(m, map.id)).toBe("- 讀書\n  - 甲\n    - 甲一\n  - 乙\n");
  });

  it("puts back no node under one of its own branch: a node the owner changed since stays, and what would loop round it", async () => {
    const m = await setup();
    const map = mindMap(m);
    // 甲一 out to the centre, 甲 under 甲一; then the owner changes 甲
    const job = await said(m, map.id, { text: script({ name: "update_nodes", input: { changes: [
      { id: map.a1, version: versionOf(m, map.id, map.a1), parent: map.root },
      { id: map.a, version: versionOf(m, map.id, map.a), parent: map.a1 },
    ] } }) });
    expect(job.status, job.reply).toBe("done");
    ownerSays(m, map.id, map.a, "我改的甲");
    const res = await call(m, "POST", `/api/spaces/${map.id}/ai/jobs/${job.id}/undo`);
    expect(res.status).toBe(409);
    const parents = new Map(live(m, map.id).map((e) => [e.id, (e.data as MindNodeData).parent]));
    expect([parents.get(map.a1), parents.get(map.a)]).toEqual([map.root, map.a1]);
  });

  it("puts a node it deleted back even when that makes a loop: the one still on the board stays where it is", async () => {
    const m = await setup();
    const map = mindMap(m);
    const move = (id: string, parent: string) => {
      const d = new MindDraft(live(m, map.id));
      d.update(id, versionOf(m, map.id, id), { parent });
      m.services.canvas.save(map.id, d.batch());
    };
    // 讀書 ─ 乙 ─ 甲 ─ 甲一; the agent changes 甲, takes 甲一 out of it and deletes it; then the owner puts 乙 under 甲一
    move(map.a, map.b);
    const job = await said(m, map.id, { text: script(
      { name: "update_nodes", input: { changes: [{ id: map.a, version: versionOf(m, map.id, map.a), text: "甲甲" }] } },
      { name: "update_nodes", input: { changes: [{ id: map.a1, version: versionOf(m, map.id, map.a1), parent: map.root }] } },
      { name: "delete_nodes", input: { ids: [map.a] } },
    ) });
    expect(job.status, job.reply).toBe("done");
    expect(outline(m, map.id)).toBe("- 讀書\n  - 乙\n  - 甲一\n");
    move(map.b, map.a1);
    expect((await call(m, "POST", `/api/spaces/${map.id}/ai/jobs/${job.id}/undo`)).status).toBe(200);
    expect(outline(m, map.id)).toBe("- 讀書\n  - 甲一\n    - 乙\n      - 甲\n");
  });

  it("puts back only what nobody changed after it, keeping a node the owner added under since", async () => {
    const m = await setup();
    const map = mindMap(m);
    const job = await said(m, map.id, {
      text: script(
        { name: "update_nodes", input: { changes: [{ id: map.b, version: versionOf(m, map.id, map.b), text: "AI 改的乙" }, { id: map.a1, version: versionOf(m, map.id, map.a1), text: "AI 改的甲一" }] } },
        { name: "add_nodes", input: { parent: map.root, nodes: [{ text: "丙" }] } },
      ),
    });
    expect(job.status, job.reply).toBe("done");
    ownerSays(m, map.id, map.b, "我改的乙");
    // the owner adds under the agent's 丙
    const c = live(m, map.id).find((e) => e.text === "丙")!.id;
    const d = new MindDraft(live(m, map.id));
    d.add(c, [{ text: "我的" }]);
    m.services.canvas.save(map.id, d.batch());
    expect((await call(m, "POST", `/api/spaces/${map.id}/ai/jobs/${job.id}/undo`)).status).toBe(200);
    expect(outline(m, map.id)).toBe("- 讀書\n  - 甲\n    - 甲一\n  - 我改的乙\n  - 丙\n    - 我的\n");

    const again = await said(m, map.id, { text: script({ name: "update_nodes", input: { changes: [{ id: map.a1, version: versionOf(m, map.id, map.a1), text: "再改" }] } }) });
    ownerSays(m, map.id, map.a1, "又被我改");
    const res = await call(m, "POST", `/api/spaces/${map.id}/ai/jobs/${again.id}/undo`);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "changed_since" });
  });

  it("keeps a node the agent added when the owner changed one under it since", async () => {
    const m = await setup();
    const map = mindMap(m);
    const job = await said(m, map.id, { text: script({ name: "add_nodes", input: { parent: map.root, nodes: [{ text: "丁", children: [{ text: "丁一" }] }, { text: "戊" }] } }) });
    expect(job.status, job.reply).toBe("done");
    const d1 = live(m, map.id).find((e) => e.text === "丁一")!.id;
    ownerSays(m, map.id, d1, "我改的丁一");
    expect((await call(m, "POST", `/api/spaces/${map.id}/ai/jobs/${job.id}/undo`)).status).toBe(200);
    // 丁一 stays (changed since), and so does 丁 above it; 戊 goes
    expect(outline(m, map.id)).toBe("- 讀書\n  - 甲\n    - 甲一\n  - 乙\n  - 丁\n    - 我改的丁一\n");
  });

  it("tells the model what the owner selected, and reads a branch", async () => {
    const m = await setup();
    const map = mindMap(m);
    const job = await said(m, map.id, { text: script({ name: "read_mindmap", input: { from: map.a } }), selected: [map.a1, "nope"] });
    const last = claude.requests.at(-1).messages.find((x: any) => x.role === "user").content.at(-1).text as string;
    expect(last).toContain("<selected>");
    expect(last).toContain(`"id":"${map.a1}"`);
    expect(last).toContain(`"text":"甲一"`);
    expect(last).toContain(`"parent":"${map.a}"`);
    expect(result(job)).toMatchObject({ selected: [map.a1], root: { id: map.a, text: "甲", children: [{ id: map.a1 }] } });
  });

  it("still draws on a free board", async () => {
    const m = await setup();
    const space = m.services.spaces.create("白板");
    const job = await said(m, space.id, { text: script({ name: "add_to_space", input: { items: [{ type: "sticky", text: "甲", x: 0, y: 0 }] } }) });
    expect(job.status, job.reply).toBe("done");
    expect(live(m, space.id).map((e) => e.text)).toEqual(["甲"]);
  });
});
