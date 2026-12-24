import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentJob, AgentThreadView } from "@think/shared";
import { makeApp, login } from "./helpers";
import { createClaudeAgent } from "../src/infrastructure/ai/claude-agent";
import { FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";
import { FAKE_SEARCH_QUERY, FAKE_SEARCH_TITLE } from "../../web/e2e/fake-agent";

let claude: Awaited<ReturnType<typeof startFakeClaude>>;
beforeAll(async () => { claude = await startFakeClaude(); });
afterAll(() => claude.close());

const setup = async () => {
  const made = makeApp({ agentModels: [createClaudeAgent({ baseURL: claude.url })] });
  return { ...made, cookie: await login(made.app) };
};
type Made = Awaited<ReturnType<typeof setup>>;
const call = (m: Made, method: string, path: string, body?: unknown) =>
  m.app.request(path, {
    method, headers: { cookie: m.cookie, "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
async function said(m: Made, id: string, text: string, more: Record<string, unknown> = {}): Promise<AgentJob> {
  const res = await call(m, "POST", `/api/articles/${id}/ai`, { files: [], text, ...more });
  expect(res.status, await res.clone().text()).toBe(202);
  const job = (await res.json()) as AgentJob;
  await m.services.agents.idle();
  const view = (await (await call(m, "GET", `/api/articles/${id}/ai/threads/${job.threadId}`)).json()) as AgentThreadView;
  const ended = view.jobs.find((j) => j.id === job.id)!;
  // what it proposed is applied, as the owner would: the tests below look at the article
  if (ended.proposal?.status === "pending") expect((await call(m, "POST", `/api/articles/${id}/ai/proposals/${ended.proposal.id}/apply`)).status).toBe(200);
  return ended;
}
const script = (...tools: unknown[]) => `工具：${JSON.stringify(tools)}`;

describe("AI 生成 reads the rest of the site", () => {
  it("searches, reads another article and whiteboard, and writes only its own article", async () => {
    const m = await setup();
    const here = m.services.reading.createArticle({ title: "這篇", body: "開頭。" });
    const other = m.services.reading.createArticle({ title: "量子筆記", body: "量子糾纏的重點。" });
    const space = m.services.spaces.create("量子白板");
    const job = await said(m, here.id, script(
      { name: "search", input: { query: "量子" } },
      { name: "read_other_article", input: { id: other.id } },
      { name: "read_other_space", input: { id: space.id } },
      { name: "edit_article", input: { edits: [{ old: "開頭。", new: `開頭，見 [[${other.id}|量子筆記]]。` }] } },
      { name: "edit_article", input: { id: other.id, edits: [{ old: "量子", new: "改掉" }] } },
    ));
    expect(job.steps.map((s) => [s.summary, s.ok])).toEqual([
      ["搜尋了「量子」", true], ["讀了「量子筆記」", true], ["讀了白板「量子白板」", true], ["提議改文章 1 處", true], ["改文章失敗", false],
    ]);
    const asked = claude.requests.at(-1);
    const results = asked.messages.flatMap((msg: any) => Array.isArray(msg.content) ? msg.content.filter((b: any) => b.type === "tool_result") : []);
    expect(JSON.parse(results[0].content).articles.map((a: any) => a.id)).toContain(other.id);
    expect(JSON.parse(results[1].content)).toMatchObject({ id: other.id, body: "量子糾纏的重點。" });
    expect(JSON.parse(results[2].content)).toMatchObject({ id: space.id, name: "量子白板", elements: [] });
    expect(m.services.reading.readArticle(here.id)!.body).toBe(`開頭，見 [[${other.id}|量子筆記]]。`);
    // the other article is only read
    expect(m.services.reading.readArticle(other.id)!.body).toBe("量子糾纏的重點。");
  });

  it("searches the web with the provider's tool only when the message turns it on, shown as a step", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "新聞", body: "開頭。" });
    // off (as sent by default): no web search tool, nothing searched
    const quiet = await said(m, a.id, "搜尋網路 只回答");
    expect(quiet.steps).toEqual([]);
    expect(quiet.webSearch).toBeUndefined();
    expect((claude.requests.at(-1).tools ?? []).some((t: any) => t.type?.startsWith("web_search"))).toBe(false);
    const job = await said(m, a.id, "搜尋網路 只回答", { webSearch: true });
    expect(job.status).toBe("done");
    expect(job.webSearch).toBe(true);
    expect(job.steps).toEqual([{ tool: "web_search", summary: `搜尋了網路：${FAKE_SEARCH_QUERY}`, ok: true }]);
    expect(job.reply).toContain(FAKE_SEARCH_TITLE);
    expect(claude.requests.at(-1).tools.at(-1)).toMatchObject({ type: "web_search_20250305" });
  });
});
