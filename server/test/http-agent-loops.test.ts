import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LoopDraft, loopDiagramOf, loopItemsOf, loopWords, type AgentJob, type AgentThreadView, type LoopItem } from "@think/shared";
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
const live = (m: Made, id: string) => m.services.canvas.open("owner", id)!.elements;
const diagramOf = (m: Made, id: string) => loopDiagramOf(loopItemsOf(live(m, id)) as LoopItem[]);
/** the variables on the server, by their words */
const words = (m: Made, id: string) => diagramOf(m, id).nodes.map((n) => loopWords(n.text));
/** the links drawn on the server, as 閱讀量+>想法 (− and 延遲 as //), sorted */
function links(m: Made, id: string) {
  const d = diagramOf(m, id);
  const w = (n: string) => loopWords(d.byId.get(n)!.text);
  return d.links.map((l) => `${w(l.data.from)}${l.data.sign}${l.data.delay ? "//" : ""}>${w(l.data.to)}`).sort();
}
const chartData = (m: Made, id: string) => live(m, id).find((e) => e.kind === "chart")!.data;
const result = (job: AgentJob) => JSON.parse(job.reply.slice(FAKE_AGENT_DONE.length));
const versionOf = (m: Made, space: string, id: string) => live(m, space).find((e) => e.id === id)!.version;
const idOf = (m: Made, space: string, text: string) => diagramOf(m, space).nodes.find((n) => loopWords(n.text) === text)!.id;

/** 閱讀量 →+ 想法 */
function loops(m: Made) {
  const space = m.services.spaces.create("成長", "loops");
  const d = new LoopDraft(live(m, space.id));
  d.add({ variables: [{ text: "閱讀量", ref: "r" }, { text: "想法", ref: "i" }], links: [{ from: "r", to: "i" }] });
  m.services.canvas.save(space.id, d.batch());
  const chart = live(m, space.id).find((e) => e.kind === "chart")!.id;
  return { id: space.id, read: idOf(m, space.id, "閱讀量"), idea: idOf(m, space.id, "想法"), chart, link: diagramOf(m, space.id).links[0]!.id };
}
/** the owner changes something meanwhile */
function ownerDoes(m: Made, space: string, change: (d: LoopDraft) => void) {
  const d = new LoopDraft(live(m, space));
  change(d);
  m.services.canvas.save(space, d.batch());
}

describe("AI 生成 on a causal loop diagram", () => {
  it("answers visitors with the same 401 for every loop diagram, and never asks the model", async () => {
    const m = await setup();
    const hidden = loops(m);
    const shown = loops(m);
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

  it("reads the diagram, adds Mermaid and variables one by one, changes, names a loop and deletes on the server, and undoes all of it", async () => {
    const m = await setup();
    const c = loops(m);
    const was = { words: words(m, c.id), links: links(m, c.id) };
    const job = await said(m, c.id, {
      text: script(
        { name: "read_loopdiagram", input: {} },
        { name: "add_to_loopdiagram", input: { mermaid: 'flowchart LR\n  A[想法] -->|"+"| B[寫作]\n  B -->|"+"| C[閱讀量]' } },
        { name: "add_to_loopdiagram", input: {
          variables: [{ text: "疲勞", ref: "f", color: "pink" }, { text: "咖啡", ref: "k" }],
          links: [{ from: "$2.matched.0.id", to: "f", delay: true }, { from: "f", to: c.read, sign: "-" }, { from: "k", to: "f", sign: "-" }],
        } },
        { name: "update_loopdiagram", input: { changes: [
          { id: c.idea, version: "$1.variables.1.version", text: "點子", color: "green" },
          { id: c.link, version: "$1.links.0.version", delay: true },
          { id: c.chart, version: "$1.chart.version", loops: [{ links: "$3.loops.1.links", name: "成長引擎" }] },
        ] } },
        { name: "delete_from_loopdiagram", input: { ids: ["$3.created.1.id"] } },
      ),
    });
    expect(job.status, job.reply).toBe("done");
    expect(job.steps.map((s) => s.summary)).toEqual([
      "讀了系統循環圖", "提議加 1 個變數、2 條連線", "提議加 2 個變數、3 條連線", "提議改 1 個變數、1 條連線、迴路的名稱", "提議刪 1 個變數、1 條連線",
    ]);
    // the model was told the rules and offered the loop diagram's tools, without the free board's or images
    const asked = claude.requests.at(-1);
    expect(asked.system).toMatch(/^You are Think Space AI/);
    expect(asked.system).toContain("系統循環圖");
    expect(asked.system).toContain("這張系統循環圖：「成長」");
    expect(asked.tools.map((t: any) => t.name)).toEqual([
      "read_loopdiagram", "add_to_loopdiagram", "update_loopdiagram", "delete_from_loopdiagram", "search", "lookup", "read_other_article", "read_other_space", "read_highlights", "read_book",
    ]);

    expect(words(m, c.id)).toEqual(["閱讀量", "點子", "寫作", "疲勞"]);
    expect(links(m, c.id)).toEqual(["寫作+>閱讀量", "疲勞->閱讀量", "閱讀量+//>點子", "點子+//>疲勞", "點子+>寫作"]);
    expect(diagramOf(m, c.id).byId.get(c.idea)!.data.color).toBe("green");
    const named = Object.values((chartData(m, c.id) as { loops: Record<string, { name: string }> }).loops);
    expect(named).toEqual([{ name: "成長引擎" }]);
    expect(job.changes.map((x) => x.kind)).toEqual(["space"]);
    // which of them it added (an open diagram selects those)
    // one write, of all it proposed: what it added and deleted again is not in it
    expect(job.changes[0]!.added).toHaveLength(6);
    expect(result(job)).toMatchObject({ deleted: expect.any(Array), loops: expect.any(Array), revision: expect.any(Number) });

    const undone = await call(m, "POST", `/api/spaces/${c.id}/ai/jobs/${job.id}/undo`);
    expect(undone.status).toBe(200);
    expect(words(m, c.id)).toEqual(was.words);
    expect(links(m, c.id)).toEqual(was.links);
    expect(chartData(m, c.id)).toEqual({ type: "loop" });
  });

  it("proposes instead of writing: the diagram is as it was until the owner applies or rejects", async () => {
    const m = await setup();
    const c = loops(m);
    const was = words(m, c.id);
    const add = { name: "add_to_loopdiagram", input: { variables: [{ text: "寫作", ref: "w" }], links: [{ from: c.idea, to: "w" }, { from: "w", to: c.read }] } };
    const job = await said(m, c.id, { text: script(add, { name: "read_loopdiagram", input: {} }) }, true);
    expect(job.proposal).toMatchObject({ status: "pending", places: 3 });
    expect(job.changes).toEqual([]);
    // the loop it proposes is read back, and nothing is drawn yet
    expect(result(job).loops).toHaveLength(1);
    expect(words(m, c.id)).toEqual(was);
    expect((await call(m, "POST", `/api/spaces/${c.id}/ai/proposals/${job.proposal!.id}/reject`)).status).toBe(200);
    expect(words(m, c.id)).toEqual(was);

    const again = await said(m, c.id, { text: script(add) }, true);
    const applied = await call(m, "POST", `/api/spaces/${c.id}/ai/proposals/${again.proposal!.id}/apply`);
    expect(applied.status).toBe(200);
    expect((await applied.json() as AgentJob).changes).toHaveLength(1);
    expect(words(m, c.id)).toEqual([...was, "寫作"]);
  });

  it("answers each add with the new ids, a ref and Mermaid's ids naming them, the variables Mermaid joined, and the loops", async () => {
    const m = await setup();
    const c = loops(m);
    const one = result(await said(m, c.id, {
      text: script({ name: "add_to_loopdiagram", input: { variables: [{ text: "寫作", ref: "w" }], links: [{ from: c.idea, to: "w" }, { from: "w", to: c.read }] } }),
    }));
    const w = idOf(m, c.id, "寫作");
    expect(one.created[0]).toEqual({ id: w, kind: "variable", ref: "w", text: "寫作", version: 1 });
    expect(one.created[1]).toMatchObject({ kind: "link", from: c.idea, to: w, sign: "+", version: 1 });
    expect(one.loops).toEqual([{ label: "R1", kind: "R", variables: [c.read, c.idea, w], links: [c.link, one.created[1].id, one.created[2].id] }]);
    const two = result(await said(m, c.id, {
      text: script({ name: "add_to_loopdiagram", input: { mermaid: 'flowchart LR\n  W[寫作] -->|"− 延遲"| T[時間]' } }),
    }));
    const t = idOf(m, c.id, "時間");
    expect(two.created.map((x: any) => [x.kind, x.ref ?? x.sign])).toEqual([["variable", "T"], ["link", "-"]]);
    expect(two.created[0].id).toBe(t);
    expect(two.matched).toEqual([{ ref: "W", id: w, version: 1 }]);
  });

  it("refuses a write on what changed since it was read, or one it cannot do, and writes nothing", async () => {
    const m = await setup();
    const c = loops(m);
    const was = links(m, c.id);
    const job = await said(m, c.id, {
      text: script({ name: "update_loopdiagram", input: { changes: [{ id: c.read, version: 1, text: "書" }, { id: c.idea, version: 99, text: "點子" }] } }),
    });
    expect(job.steps).toEqual([{ tool: "update_loopdiagram", summary: "系統循環圖被改過，重讀", ok: false }]);
    expect(job.changes).toEqual([]);
    // (the same tool failing three times running ends the message: they take turns)
    const bad = await said(m, c.id, {
      text: script(
        { name: "delete_from_loopdiagram", input: { ids: [c.chart] } },
        { name: "add_to_loopdiagram", input: { mermaid: "flowchart LR\n A --> B", variables: [{ text: "x" }] } },
        { name: "update_loopdiagram", input: { changes: [{ id: c.read, version: 1, sign: "-" }] } },
        { name: "add_to_loopdiagram", input: {} },
        { name: "update_loopdiagram", input: { changes: [{ id: c.read, version: 1 }] } },
        { name: "add_to_loopdiagram", input: { variables: [{ text: "閱讀量" }] } },
        { name: "update_loopdiagram", input: { changes: [{ id: c.chart, version: 1, loops: [{ links: [c.link], name: "x" }] }] } },
      ),
    });
    expect(bad.steps.map((s) => [s.summary, s.ok])).toEqual([
      ["改系統循環圖失敗", false], ["加變數失敗", false], ["改系統循環圖失敗", false], ["加變數失敗", false], ["改系統循環圖失敗", false],
      ["改系統循環圖失敗", false], ["改系統循環圖失敗", false],
    ]);
    expect(links(m, c.id)).toEqual(was);
    expect(words(m, c.id)).toEqual(["閱讀量", "想法"]);
  });

  it("deletes nothing the owner changed after the agent read it", async () => {
    const m = await setup();
    const c = loops(m);
    const res = await call(m, "POST", `/api/spaces/${c.id}/ai`, {
      files: [], text: `等一下 ${script({ name: "read_loopdiagram", input: {} }, { name: "delete_from_loopdiagram", input: { ids: [c.idea] } })}`,
    });
    const started = (await res.json()) as AgentJob;
    const steps = async () => ((await (await call(m, "GET", `/api/spaces/${c.id}/ai/threads/${started.threadId}`)).json()) as AgentThreadView).jobs[0]!.steps;
    // (the fake waits before its second step: the owner retypes 想法 meanwhile, which the delete would take away)
    for (let i = 0; i < 200 && (await steps()).length === 0; i++) await new Promise((r) => setTimeout(r, 25));
    ownerDoes(m, c.id, (d) => d.update(c.idea, versionOf(m, c.id, c.idea), { text: "我的想法" }));
    await m.services.agents.idle();
    expect(await steps()).toEqual([{ tool: "read_loopdiagram", summary: "讀了系統循環圖", ok: true }, { tool: "delete_from_loopdiagram", summary: "系統循環圖被改過，重讀", ok: false }]);
    expect(words(m, c.id)).toEqual(["閱讀量", "我的想法"]);
  }, 20_000);

  it("puts back only what nobody changed after it, keeping a variable it added that the owner linked to since", async () => {
    const m = await setup();
    const c = loops(m);
    const job = await said(m, c.id, {
      text: script(
        { name: "update_loopdiagram", input: { changes: [{ id: c.read, version: versionOf(m, c.id, c.read), color: "blue" }, { id: c.idea, version: versionOf(m, c.id, c.idea), text: "AI 的想法" }] } },
        { name: "add_to_loopdiagram", input: { variables: [{ text: "寫作", ref: "w" }, { text: "時間", ref: "t" }], links: [{ from: c.idea, to: "w" }, { from: "t", to: "w" }] } },
      ),
    });
    expect(job.status, job.reply).toBe("done");
    ownerDoes(m, c.id, (d) => d.update(c.idea, versionOf(m, c.id, c.idea), { text: "我的想法" }));
    // the owner links a variable of their own to the agent's 寫作
    const w = idOf(m, c.id, "寫作");
    ownerDoes(m, c.id, (d) => d.add({ variables: [{ text: "截稿", ref: "d" }], links: [{ from: "d", to: w, sign: "+" }] }));
    expect((await call(m, "POST", `/api/spaces/${c.id}/ai/jobs/${job.id}/undo`)).status).toBe(200);
    // 寫作 stays (the owner's link goes to it); 時間 and the links it made go; 閱讀量 is put back, 想法 is the owner's
    expect(words(m, c.id)).toEqual(["閱讀量", "我的想法", "寫作", "截稿"]);
    expect(links(m, c.id)).toEqual(["截稿+>寫作", "閱讀量+>我的想法"]);
    expect(diagramOf(m, c.id).byId.get(c.read)!.data.color).toBeUndefined();

    const again = await said(m, c.id, { text: script({ name: "update_loopdiagram", input: { changes: [{ id: c.read, version: versionOf(m, c.id, c.read), text: "書" }] } }) });
    ownerDoes(m, c.id, (d) => d.update(c.read, versionOf(m, c.id, c.read), { text: "閱讀時間" }));
    const res = await call(m, "POST", `/api/spaces/${c.id}/ai/jobs/${again.id}/undo`);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "changed_since" });
    expect(words(m, c.id)[0]).toBe("閱讀時間");
  });

  it("tells the model what the owner selected, variables and links", async () => {
    const m = await setup();
    const c = loops(m);
    const job = await said(m, c.id, { text: script({ name: "read_loopdiagram", input: {} }), selected: [c.read, c.link, "nope"] });
    const last = claude.requests.at(-1).messages.find((x: any) => x.role === "user").content.at(-1).text as string;
    expect(last).toContain("<selected>");
    expect(last).toContain(`"kind":"variable","id":"${c.read}"`);
    expect(last).toContain(`"text":"閱讀量"`);
    expect(last).toContain(`"kind":"link","id":"${c.link}","version":1,"from":"${c.read}","to":"${c.idea}","sign":"+"`);
    expect(result(job)).toMatchObject({ selected: [c.read, c.link], variables: [{ id: c.read }, { id: c.idea }], links: [{ id: c.link }], loops: [] });
    expect(result(job).chart).toEqual({ id: c.chart, version: 1 });
  });
});
