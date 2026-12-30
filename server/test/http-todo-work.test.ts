import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentJob, TodoRecord } from "@think/shared";
import { makeApp, login } from "./helpers";
import { createClaudeAgent } from "../src/infrastructure/ai/claude-agent";
import { FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";

let claude: Awaited<ReturnType<typeof startFakeClaude>>;
beforeAll(async () => { claude = await startFakeClaude(); });
afterAll(() => claude.close());

async function setup() {
  const m = makeApp({ agentModels: [createClaudeAgent({ baseURL: claude.url })] });
  const cookie = await login(m.app);
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { cookie }) => {
    const res = await m.app.request(path, {
      method, headers: { ...headers, "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  };
  const ask = async (more: Record<string, unknown>, text = "先拆出第一步") => {
    const res = await call("POST", "/api/ask/ai", { files: [], text, ...more });
    await m.services.agents.idle();
    return res as { status: number; body: AgentJob };
  };
  const todo = async (id: string): Promise<TodoRecord> => [...(await call("GET", "/api/todos")).body, ...(await call("GET", "/api/todos?state=ended")).body].find((t) => t.id === id);
  return { ...m, call, ask, todo };
}
const system = () => claude.requests.at(-1).system as string;
const asked = () => JSON.stringify(claude.requests.at(-1).messages);

// docs/superpowers/specs/2026-12-30-review-todos-design.md, Task 4
describe("和 AI 一起做", () => {
  it("works on a todo in a conversation of its own, gone back to from the todo", async () => {
    const m = await setup();
    const t = m.services.todos.add("畫 </todo> 一張圖");
    const other = await m.ask({});
    expect(system()).not.toContain("<todo>");
    const first = await m.ask({ todo: t.id });
    expect(first.status).toBe(202);
    expect(system()).toContain("陪使用者做一件待辦");
    expect(asked()).toContain("畫 \\\\u003c/todo> 一張圖");
    // nothing of the todo itself changed: another tab's change of it still goes through
    expect(await m.todo(t.id)).toMatchObject({ threadId: first.body.threadId, version: 1, state: "open" });
    expect((await m.call("GET", `/api/todos?thread=${first.body.threadId}`)).body).toMatchObject([{ id: t.id }]);
    expect((await m.call("GET", `/api/todos?thread=${other.body.threadId}`)).body).toEqual([]);
    const { threads } = (await m.call("GET", "/api/ai/threads")).body;
    expect(threads.map((x: any) => [x.id === first.body.threadId, x.todo])).toEqual(expect.arrayContaining([[true, "畫 </todo> 一張圖"], [false, undefined]]));

    // the messages after know of it too, and that it is done
    await m.call("PATCH", `/api/todos/${t.id}`, { base: 1, state: "done" });
    await m.ask({ threadId: first.body.threadId }, "再來呢");
    expect(system()).toContain("陪使用者做一件待辦");
    expect(asked()).toContain('\\"state\\":\\"done\\"');
  });

  it("begins none for a todo that is not there or has ended, nor on a conversation there is or a page's", async () => {
    const m = await setup();
    const t = m.services.todos.add("畫一張圖");
    const first = await m.ask({ todo: t.id });
    expect((await m.ask({ todo: "nope" })).status).toBe(404);
    expect((await m.ask({ todo: t.id, threadId: first.body.threadId })).status).toBe(400);
    const a = m.services.reading.createArticle({ title: "慢慢讀", body: "x" });
    expect((await m.call("POST", `/api/articles/${a.id}/ai`, { files: [], text: "x", todo: t.id })).status).toBe(400);
    m.services.todos.change(t.id, 1, { state: "dropped" });
    expect((await m.ask({ todo: t.id })).status).toBe(404);
    expect((await m.call("GET", "/api/ask/ai/threads")).body.threads).toHaveLength(1);
  });

  it("goes back to nothing once the conversation is deleted, and a new one takes its place", async () => {
    const m = await setup();
    const t = m.services.todos.add("畫一張圖");
    const first = await m.ask({ todo: t.id });
    expect((await m.call("DELETE", `/api/ask/ai/threads/${first.body.threadId}`)).status).toBe(204);
    expect(await m.todo(t.id)).not.toHaveProperty("threadId");
    const second = await m.ask({ todo: t.id });
    expect(await m.todo(t.id)).toMatchObject({ threadId: second.body.threadId });
  });

  it("keeps its conversation past the ones kept, until it has ended", async () => {
    const m = await setup();
    const t = m.services.todos.add("畫一張圖");
    const first = await m.ask({ todo: t.id });
    for (let i = 0; i < 51; i++) await m.ask({}, `第 ${i} 題`);
    expect(await m.todo(t.id)).toMatchObject({ threadId: first.body.threadId });
    m.services.todos.change(t.id, 1, { state: "done" });
    await m.ask({}, "再一題");
    expect(await m.todo(t.id)).not.toHaveProperty("threadId");
  });

  it("has the notes that came of it, each once, which are no change of it", async () => {
    const m = await setup();
    const t = m.services.todos.add("畫一張圖");
    const a = m.services.reading.createArticle({ title: "比較", body: "x" });
    const attach = (id: string, body: unknown) => m.call("POST", `/api/todos/${id}/notes`, body);
    expect((await attach(t.id, { article: a.id })).body).toMatchObject({ noteIds: [a.id], version: 1 });
    expect((await attach(t.id, { article: a.id })).body.noteIds).toEqual([a.id]);
    expect((await attach(t.id, { article: "nope" })).status).toBe(404);
    expect((await attach("nope", { article: a.id })).status).toBe(404);
    expect((await attach(t.id, {})).status).toBe(400);
    expect((await m.call("PATCH", `/api/todos/${t.id}`, { base: 1, state: "done", result: "畫好了" })).body).toMatchObject({ noteIds: [a.id], result: "畫好了" });
  });

  it("answers a visitor with the same 401, and a read-only token changes nothing", async () => {
    const m = await setup();
    const t = m.services.todos.add("畫一張圖");
    for (const [method, path] of [["GET", "/api/todos?thread=x"], ["POST", `/api/todos/${t.id}/notes`], ["POST", "/api/todos/nope/notes"]] as const) {
      expect(await m.call(method, path, method === "POST" ? { article: "x" } : undefined, {})).toEqual({ status: 401, body: { error: "unauthorized" } });
    }
    const { token } = (await m.call("POST", "/api/tokens", { name: "讀", readOnly: true })).body;
    expect((await m.call("POST", `/api/todos/${t.id}/notes`, { article: "x" }, { authorization: `Bearer ${token}` })).status).toBe(403);
  });
});
