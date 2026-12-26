import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentJob } from "@think/shared";
import { makeApp, login } from "./helpers";
import { createClaudeAgent } from "../src/infrastructure/ai/claude-agent";
import { FAKE_CLAUDE_BUSY_KEY, FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";

// what each AI message used (docs/adr/0110-agent-usage.md): kept in agent_jobs, for whoever looks in the database
let claude: Awaited<ReturnType<typeof startFakeClaude>>;
beforeAll(async () => { claude = await startFakeClaude({ waitMs: 5000 }); });
afterAll(() => claude.close());

const MAKE = '工具：[{"name":"read_article","input":{}},{"name":"set_article_title","input":{"title":"新"}}]';

async function setup(opts: { agentLimitMs?: number } = {}) {
  const m = makeApp({ agentModels: [createClaudeAgent({ baseURL: claude.url })], ...opts });
  const cookie = await login(m.app);
  const a = m.services.reading.createArticle({ title: "筆記", body: "甲\n" });
  const post = (path: string, body: unknown, key = FAKE_CLAUDE_KEY) => m.app.request(`/api/articles/${a.id}/ai${path}`, {
    method: "POST", headers: { cookie, "content-type": "application/json", "X-Think-Key-Anthropic": key }, body: JSON.stringify(body),
  });
  const send = async (text: string, key?: string) => {
    const res = await post("", { files: [], text }, key);
    expect(res.status).toBe(202);
    return (await res.json()) as AgentJob;
  };
  const kept = (id: string) => m.db.prepare(
    "SELECT status, model, created_at, ended_at, asks, input_tokens, cached_tokens, output_tokens FROM agent_jobs WHERE id = ?").get(id);
  const shown = (job: AgentJob) => m.services.agents.thread("article", a.id, job.threadId).jobs.find((j) => j.id === job.id);
  return { ...m, post, send, kept, shown };
}

describe("what an AI message used", () => {
  it("keeps its model, when it ended, how many times the model was asked and the tokens of all of them", async () => {
    const m = await setup();
    const started = m.clock.t;
    const job = await m.send(MAKE);
    m.clock.t += 5000;
    await m.services.agents.idle();
    expect(m.kept(job.id)).toEqual({
      status: "done", model: expect.stringMatching(/^claude-/), created_at: started, ended_at: started + 5000,
      asks: 3, input_tokens: 42, cached_tokens: 12, output_tokens: 30,
    });
  });

  it("tells the page: its model, how long it took and its tokens; nothing while it runs", async () => {
    const m = await setup();
    const started = await m.send(MAKE);
    expect(started.used).toBeUndefined();
    m.clock.t += 5000;
    await m.services.agents.idle();
    expect(m.shown(started)).toMatchObject({ model: expect.stringMatching(/^claude-/), used: { ms: 5000, asks: 3, tokens: { input: 42, cached: 12, output: 30 } } });
    const busy = await m.send("hi", FAKE_CLAUDE_BUSY_KEY);
    await m.services.agents.idle();
    expect(m.shown(busy)!.used).toEqual({ ms: 0, asks: 1 });
    // a message from before it was counted
    m.db.prepare("UPDATE agent_jobs SET ended_at = NULL, asks = NULL WHERE id = ?").run(started.id);
    expect(m.shown(started)!.used).toBeUndefined();
  });

  it("keeps them for a message that failed: asked, and no tokens known", async () => {
    const m = await setup();
    const job = await m.send("hi", FAKE_CLAUDE_BUSY_KEY);
    await m.services.agents.idle();
    expect(m.kept(job.id)).toMatchObject({
      status: "failed", model: expect.stringMatching(/^claude-/), ended_at: m.clock.t, asks: 1,
      input_tokens: null, cached_tokens: null, output_tokens: null,
    });
  });

  it("keeps them for one that was stopped (what its earlier answers used) or ran out of time", async () => {
    const m = await setup();
    const before = claude.requests.length;
    const stopped = await m.send(`等一下 ${MAKE}`);
    // the first answer came, the second is awaited
    await expect.poll(() => claude.requests.length - before, { interval: 5 }).toBe(2);
    m.clock.t += 700;
    await m.post(`/jobs/${stopped.id}/stop`, {});
    await m.services.agents.idle();
    expect(m.kept(stopped.id)).toMatchObject({
      status: "stopped", model: expect.stringMatching(/^claude-/), ended_at: m.clock.t, asks: 2, input_tokens: 14, cached_tokens: 4, output_tokens: 10,
    });

    const short = await setup({ agentLimitMs: 100 });
    const late = await short.send(`慢慢來 ${MAKE}`);
    await short.services.agents.idle();
    expect(short.kept(late.id)).toMatchObject({ status: "failed", ended_at: short.clock.t, asks: 1, input_tokens: null });
  });
});
