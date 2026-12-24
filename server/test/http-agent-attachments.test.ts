import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { AgentJob } from "@think/shared";
import { makeApp, login } from "./helpers";
import { createClaudeAgent } from "../src/infrastructure/ai/claude-agent";
import { FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";

let claude: Awaited<ReturnType<typeof startFakeClaude>>;
beforeAll(async () => { claude = await startFakeClaude(); });
afterAll(() => claude.close());

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const setup = async (opts: Parameters<typeof makeApp>[0] = {}) => {
  const made = makeApp({ agentModels: [createClaudeAgent({ baseURL: claude.url })], ...opts });
  return { ...made, cookie: await login(made.app) };
};
type Made = Awaited<ReturnType<typeof setup>>;
const call = (m: Made, method: string, path: string, body?: unknown) =>
  m.app.request(path, {
    method,
    headers: { cookie: m.cookie, "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
async function ask(m: Made, path: string, body: Record<string, unknown>): Promise<AgentJob> {
  const res = await call(m, "POST", path, { files: [], ...body });
  expect(res.status, await res.clone().text()).toBe(202);
  const job = (await res.json()) as AgentJob;
  await m.services.agents.idle();
  return job;
}
/** what the model was given in the last request: each user message's text and its images */
const userTurns = () => claude.requests.at(-1).messages
  .filter((msg: any) => msg.role === "user" && Array.isArray(msg.content) && msg.content.some((b: any) => b.type === "text"))
  .map((msg: any) => ({
    text: msg.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n"),
    images: msg.content.filter((b: any) => b.type === "image").map((b: any) => b.source.data),
  }));
const image = (name: string) => ({ kind: "image", name, mediaType: "image/png", base64: PNG });
const text = (name: string) => ({ kind: "text", name, text: `內容 ${name}` });
const tick = () => new Promise((r) => setTimeout(r, 30));

describe("附件留在對話串裡（2026-12-02）", () => {
  it("問 AI：之後的訊息照樣帶著前面附的圖，放在它自己那則", async () => {
    const m = await setup();
    const first = await ask(m, "/api/ask/ai", { text: "只回答 看圖", files: [image("a.png")] });
    await ask(m, "/api/ask/ai", { text: "只回答 再說一次", threadId: first.threadId });
    const turns = userTurns();
    expect(turns).toHaveLength(2);
    expect(turns[0]).toMatchObject({ images: [PNG] });
    expect(turns[0].text).toContain("a.png");
    expect(turns[1].images).toEqual([]);
    expect(turns[1].text).not.toContain("沒有一起送來");
    expect(m.db.prepare("SELECT COUNT(*) AS n FROM agent_files").get()).toEqual({ n: 1 });
  });

  it("超過 20 個時最舊的不送，並告訴 AI 是哪幾個", async () => {
    const m = await setup();
    let threadId: string | undefined;
    for (let i = 0; i < 5; i++) {
      const files = Array.from({ length: 5 }, (_, j) => text(`f${i}-${j}.txt`));
      threadId = (await ask(m, "/api/ask/ai", { text: `只回答 第 ${i} 則`, files, ...(threadId ? { threadId } : {}) })).threadId;
    }
    await ask(m, "/api/ask/ai", { text: "只回答 最後", threadId });
    const turns = userTurns();
    expect(turns[0].text).not.toContain("內容 f0-0.txt");
    expect(turns[1].text).toContain("內容 f1-0.txt");
    const last = turns.at(-1)!.text;
    expect(last).toContain("沒有一起送來");
    for (let j = 0; j < 5; j++) expect(last).toContain(`f0-${j}.txt`);
    expect(last).not.toContain("f1-0.txt");
  });

  it("刪掉對話串時連附件一起刪（資料庫與磁碟）", async () => {
    const m = await setup();
    const first = await ask(m, "/api/ask/ai", { text: "只回答 看圖", files: [image("a.png"), text("b.txt")] });
    const dir = join(m.filesDir, "attachments");
    expect(readdirSync(dir)).toHaveLength(2);
    expect((await call(m, "DELETE", `/api/ask/ai/threads/${first.threadId}`)).status).toBe(204);
    await tick();
    expect(m.db.prepare("SELECT COUNT(*) AS n FROM agent_files").get()).toEqual({ n: 0 });
    expect(m.db.prepare("SELECT COUNT(*) AS n FROM file_backups WHERE kind = 'attachment'").get()).toEqual({ n: 0 });
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  });

  it("附件算進帳號的空間：滿了就不收", async () => {
    const m = await setup({ quota: { limit: () => 10, used: () => 0 } });
    const res = await call(m, "POST", "/api/ask/ai", { files: [image("a.png")], text: "只回答 看圖" });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "quota_exceeded" });
    // without files there is nothing to keep
    expect((await call(m, "POST", "/api/ask/ai", { files: [], text: "只回答 你好" })).status).toBe(202);
    await m.services.agents.idle();
  });

  it("AI 生成（文章）也一樣", async () => {
    const m = await setup();
    const a = m.services.reading.createArticle({ title: "x", body: "y" });
    const first = await ask(m, `/api/articles/${a.id}/ai`, { text: "只回答 看圖", files: [image("a.png")] });
    await ask(m, `/api/articles/${a.id}/ai`, { text: "只回答 再一次", threadId: first.threadId });
    const turns = userTurns();
    expect(turns[0].images).toEqual([PNG]);
    expect(turns[1].images).toEqual([]);
  });
});
