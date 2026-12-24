import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import type { AgentJob, AgentThreadView } from "@think/shared";
import { makeApp, login } from "./helpers";
import { FakeImageMaker } from "./fakes/fake-image-maker";
import { createClaudeAgent } from "../src/infrastructure/ai/claude-agent";
import { FAKE_CLAUDE_KEY, startFakeClaude } from "../../web/e2e/fake-claude";
import { createCloudflareImageMaker } from "../src/infrastructure/ai/cloudflare-image";
import { FAKE_CLOUDFLARE_KEY, FAKE_CLOUDFLARE_SPENT_KEY, FAKE_CLOUDFLARE_SPENT_TOKEN, startFakeCloudflare } from "../../web/e2e/fake-cloudflare";

let claude: Awaited<ReturnType<typeof startFakeClaude>>;
let cloudflare: Awaited<ReturnType<typeof startFakeCloudflare>>;
beforeAll(async () => { claude = await startFakeClaude(); cloudflare = await startFakeCloudflare(); });
afterAll(async () => { await claude.close(); await cloudflare.close(); });

const OPENAI = "sk-proj-good-1234";
const BOTH = { "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY, "X-Think-Key-OpenAI": OPENAI };

function setup(opts: { quota?: { limit(): number | null; used(): number } } = {}) {
  const openai = new FakeImageMaker("openai");
  const made = makeApp({
    agentModels: [createClaudeAgent({ baseURL: claude.url })], imageMakers: [openai, createCloudflareImageMaker({ baseURL: cloudflare.url })], quota: opts.quota,
  });
  return { ...made, openai };
}
type Made = ReturnType<typeof setup> & { cookie: string };
const call = (m: Made, method: string, path: string, body?: unknown, keys: Record<string, string> = BOTH) =>
  m.app.request(path, {
    method, headers: { cookie: m.cookie, ...(body === undefined ? {} : { "content-type": "application/json" }), ...keys },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const script = (...tools: unknown[]) => `幫我 工具：${JSON.stringify(tools)}`;
async function said(m: Made, id: string, body: Record<string, unknown>, keys?: Record<string, string>): Promise<AgentJob> {
  const res = await call(m, "POST", `/api/articles/${id}/ai`, { files: [], ...body }, keys);
  expect(res.status, await res.clone().text()).toBe(202);
  const job = (await res.json()) as AgentJob;
  await m.services.agents.idle();
  const view = (await (await call(m, "GET", `/api/articles/${id}/ai/threads/${job.threadId}`)).json()) as AgentThreadView;
  const ended = view.jobs.find((j) => j.id === job.id)!;
  // what it proposed is applied, as the owner would: the tests below look at the article
  if (ended.proposal?.status === "pending") expect((await call(m, "POST", `/api/articles/${id}/ai/proposals/${ended.proposal.id}/apply`)).status).toBe(200);
  return ended;
}
const filesIn = (body: string) => [...body.matchAll(/\/api\/files\/([\w-]+)\/display/g)].map((x) => x[1]!);
const png = async (color: string) => (await sharp({ create: { width: 12, height: 8, channels: 3, background: color } }).png().toBuffer()).toString("base64");

describe("AI 生成's pictures", () => {
  it("draws with the 生圖 model and the key that came, and puts the picture in the article", async () => {
    const m = { ...setup(), cookie: "" } as Made;
    m.cookie = await login(m.app);
    const a = m.services.reading.createArticle({ title: "貓", body: "開頭。" });
    const job = await said(m, a.id, {
      text: script({ name: "generate_image", input: { prompt: "一隻紅色的貓" } }, { name: "insert_in_article", input: { text: "$1.markdown" } }),
    });
    expect(job.status).toBe("done");
    expect(job.steps.map((s) => s.summary)).toEqual(["畫了一張圖", "提議在文章加一段"]);
    expect(m.openai.calls.map((c) => [c.ask.prompt, c.config])).toEqual([["一隻紅色的貓", { provider: "openai", model: "gpt-image-2.6-flare", apiKey: OPENAI }]]);
    const body = m.services.reading.readArticle(a.id)!.body;
    expect(body).toMatch(/^開頭。\n\n!\[一隻紅色的貓\]\(\/api\/files\/[\w-]+\/display\)\n$/);
    const [fileId] = filesIn(body);
    expect((await call(m, "GET", `/api/files/${fileId}/display`)).status).toBe(200);
    // the agent's own key went to Claude alone, OpenAI's to the picture alone
    expect(claude.keys.at(-1)).toBe(FAKE_CLAUDE_KEY);
  });

  it("says when there is no key to draw with, a full account, or a refused picture, and the message still ends well", async () => {
    const m = { ...setup({ quota: { limit: () => 100, used: () => 100 } }), cookie: "" } as Made;
    m.cookie = await login(m.app);
    const a = m.services.reading.createArticle({ title: "貓", body: "開頭。" });
    const draw = script({ name: "generate_image", input: { prompt: "貓" } });
    const noKey = await said(m, a.id, { text: draw }, { "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY });
    expect(noKey.status).toBe("done");
    expect(noKey.steps).toEqual([{ tool: "generate_image", summary: "生圖需要 key", ok: false }]);
    expect(noKey.reply).toContain("生圖需要 OpenAI 或 Cloudflare 的 key");
    const full = await said(m, a.id, { text: draw });
    expect(full.steps[0]).toEqual({ tool: "generate_image", summary: "空間已滿", ok: false });
    expect(m.openai.calls).toEqual([]);
    expect(m.services.reading.readArticle(a.id)!.version).toBe(1);
  });

  it("keeps an SVG as a picture, never as an SVG, with its script and links gone", async () => {
    const m = { ...setup(), cookie: "" } as Made;
    m.cookie = await login(m.app);
    const a = m.services.reading.createArticle({ title: "圖表", body: "開頭。" });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20" onload="alert(1)"><script>alert(1)</script><rect width="30" height="20" fill="#c33"/><image href="https://evil.example/x.png"/><text x="2" y="12">貓</text></svg>';
    const job = await said(m, a.id, { text: script({ name: "draw_svg", input: { svg, title: "長條圖" } }, { name: "insert_in_article", input: { text: "$1.markdown" } }) });
    expect(job.steps.map((s) => s.summary)).toEqual(["畫了一張 SVG 圖", "提議在文章加一段"]);
    const body = m.services.reading.readArticle(a.id)!.body;
    expect(body).toMatch(/!\[長條圖\]\(\/api\/files\/[\w-]+\/display\)/);
    expect(body).not.toContain("<svg");
    const res = await call(m, "GET", `/api/files/${filesIn(body)[0]}/display`);
    expect(res.headers.get("content-type")).toBe("image/webp");
    // not an SVG
    const bad = await said(m, a.id, { text: script({ name: "draw_svg", input: { svg: "<div>no</div>" } }) });
    expect(bad.steps[0]!.ok).toBe(false);
  });

  it("keeps only the attachment it is asked to, once", async () => {
    const m = { ...setup(), cookie: "" } as Made;
    m.cookie = await login(m.app);
    const a = m.services.reading.createArticle({ title: "相片", body: "開頭。" });
    const files = [
      { kind: "image", name: "red.png", mediaType: "image/png", base64: await png("#cc3333") },
      { kind: "image", name: "blue.png", mediaType: "image/png", base64: await png("#3333cc") },
      { kind: "text", name: "notes.txt", text: "筆記" },
    ];
    const job = await said(m, a.id, {
      files,
      text: script(
        { name: "save_attachment", input: { index: 2 } }, { name: "save_attachment", input: { index: 2 } },
        { name: "save_attachment", input: { index: 3 } }, { name: "insert_in_article", input: { text: "$1.markdown" } },
      ),
    });
    expect(job.steps.map((s) => [s.summary, s.ok])).toEqual([["存了附的圖", true], ["存了附的圖", true], ["存附件失敗", false], ["提議在文章加一段", true]]);
    expect(job.files).toBe(3);
    const body = m.services.reading.readArticle(a.id)!.body;
    expect(body).toMatch(/!\[blue\]\(\/api\/files\/[\w-]+\/display\)/);
    const count = (m.db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n;
    expect(count).toBe(1);
  });
});

describe("AI 生成's pictures from Cloudflare (2026-11-30)", () => {
  const CF = { "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY, "X-Think-Key-Cloudflare": FAKE_CLOUDFLARE_KEY };

  it("draws with FLUX.1 Schnell when Cloudflare's is the only picture key, and OpenAI is never asked", async () => {
    const m = { ...setup(), cookie: "" } as Made;
    m.cookie = await login(m.app);
    const a = m.services.reading.createArticle({ title: "海", body: "開頭。" });
    const before = cloudflare.runs.length;
    const job = await said(m, a.id, {
      text: script({ name: "generate_image", input: { prompt: "藍色的海" } }, { name: "insert_in_article", input: { text: "$1.markdown" } }),
    }, CF);
    expect(job.steps.map((s) => [s.summary, s.ok])).toEqual([["畫了一張圖", true], ["提議在文章加一段", true]]);
    expect(cloudflare.runs.slice(before).map((r) => r.model)).toEqual(["@cf/black-forest-labs/flux-1-schnell"]);
    expect(m.openai.calls).toEqual([]);
    expect(m.services.reading.readArticle(a.id)!.body).toMatch(/!\[藍色的海\]\(\/api\/files\/[\w-]+\/display\)/);
  });

  it("says Cloudflare's models cannot draw from an attachment, before asking Cloudflare", async () => {
    const m = { ...setup(), cookie: "" } as Made;
    m.cookie = await login(m.app);
    const a = m.services.reading.createArticle({ title: "相片", body: "開頭。" });
    const before = cloudflare.runs.length;
    const job = await said(m, a.id, {
      files: [{ kind: "image", name: "red.png", mediaType: "image/png", base64: await png("#cc3333") }],
      text: script({ name: "generate_image", input: { prompt: "照這張畫", from: [1] } }),
    }, CF);
    expect(job.steps).toEqual([{ tool: "generate_image", summary: "生圖模型不能參考附件", ok: false }]);
    expect(job.reply).toContain("不能參考附件");
    expect(cloudflare.runs.length).toBe(before);
  });

  it("says a spent day's Neurons plainly, with no token in it", async () => {
    const m = { ...setup(), cookie: "" } as Made;
    m.cookie = await login(m.app);
    const a = m.services.reading.createArticle({ title: "貓", body: "開頭。" });
    const job = await said(m, a.id, { text: script({ name: "generate_image", input: { prompt: "貓" } }) },
      { "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY, "X-Think-Key-Cloudflare": FAKE_CLOUDFLARE_SPENT_KEY });
    expect(job.steps[0]).toEqual({ tool: "generate_image", summary: "生圖失敗", ok: false });
    expect(job.reply).toContain("免費額度");
    expect(JSON.stringify(job)).not.toContain(FAKE_CLOUDFLARE_SPENT_TOKEN);
  });

  it("tries a Cloudflare key on the settings page, and keeps nothing", async () => {
    const m = { ...setup(), cookie: "" } as Made;
    m.cookie = await login(m.app);
    const check = (apiKey: string) => call(m, "POST", "/api/settings/ai-keys/cloudflare/check", { apiKey }, {});
    expect(await (await check(FAKE_CLOUDFLARE_KEY)).json()).toEqual({ ok: true });
    const bad = await check("0123456789abcdef0123456789abcdef:cf-wrong-token-00000000000099");
    expect([bad.status, await bad.json()]).toEqual([400, { error: "invalid_key" }]);
    expect((await call(m, "POST", "/api/settings/ai-keys/groq/check", { apiKey: "gsk_aaaaaaaaaaaa" }, {})).status).toBe(400);
    // a visitor gets the one 401
    const visitor = await m.app.request("/api/settings/ai-keys/cloudflare/check", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ apiKey: FAKE_CLOUDFLARE_KEY }),
    });
    expect(visitor.status).toBe(401);
  });
});
