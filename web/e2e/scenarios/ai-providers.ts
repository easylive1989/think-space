import sharp from "sharp";
import type { Page } from "playwright-core";
import type { ElementRecord } from "@think/shared";
import type { Harness } from "../harness";
import { equal, eventually, nextDialog, visible } from "../assert";
import { aiDialog } from "../ai-dialog";
import { applyProposal, proposalCard } from "../board-proposals";
import { createSpace, getElements, keepAiKeys, vaultContents } from "../fixtures";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { FAKE_OPENAI_KEY } from "../fake-openai";
import { FAKE_CLOUDFLARE_ACCOUNT, FAKE_CLOUDFLARE_KEY, FAKE_CLOUDFLARE_TOKEN } from "../fake-cloudflare";

const SHOTS = process.env.E2E_SHOTS;

const script = (...tools: unknown[]) => `幫我畫 工具：${JSON.stringify(tools)}`;
const live = async (h: Harness, id: string) => (await getElements(h, id)).filter((e: ElementRecord) => !(e.data as { isDeleted?: boolean }).isDeleted);
const panel = (page: Page) => aiDialog(page).dialog;
/** the agent's own asks (its rules start so), not a translation's */
const isAgent = (r: any) => String(r.instructions ?? r.system ?? "").startsWith("You are Think Space AI");
/** a message to AI on the article or whiteboard open (問 AI's dialog), with files attached; resolves once it has run to its end */
async function tell(page: Page, text: string, files: { name: string; mimeType: string; buffer: Buffer }[] = []) {
  const ai = aiDialog(page);
  await ai.open();
  await visible(ai.box);
  if (files.length) {
    await panel(page).getByLabel("選擇要附的檔案").setInputFiles(files);
    await eventually(() => panel(page).locator(".ask-files li").count(), files.length, "the files attached");
    await eventually(() => panel(page).getByRole("status").filter({ hasText: "讀取中…" }).count(), 0, "the files read");
  }
  const before = await ai.messages.count();
  await ai.say(text);
  await ai.ended(before + 1);
}
async function openSpace(h: Harness, page: Page, id: string) {
  await page.goto(`${h.baseUrl}/s/${id}`);
  await visible(page.locator(".excalidraw"));
}
async function openArticle(h: Harness, page: Page, id: string) {
  await page.goto(`${h.baseUrl}/read/${id}`);
  await visible(page.locator(".article-top"));
}
async function choose(h: Harness, page: Page, which: "翻譯" | "AI 生成", value: string) {
  await page.goto(`${h.baseUrl}/settings/ai`);
  await page.getByLabel(`${which}的模型`, { exact: true }).selectOption(value);
  const [provider, model] = value.split("/");
  await eventually(async () => {
    const s = await (await h.api(which === "翻譯" ? "/api/settings/ai" : "/api/settings/agent")).json();
    return `${s.provider}/${s.model}`;
  }, `${provider}/${model}`, `${which} uses ${value}`);
}
async function translate(h: Harness, page: Page, id: string, title: string) {
  await page.goto(`${h.baseUrl}/inbox/read/${id}`);
  await visible(page.getByRole("heading", { name: title, level: 1 }));
  await page.getByRole("button", { name: "翻譯", exact: true }).click();
  await visible(page.getByRole("heading", { name: `譯：${title}`, level: 1 }));
}
const article = async (h: Harness, title: string, body: string) =>
  (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title, body }) })).json()).id as string;
/** an article sent into the inbox: only there is one translated (2026-11-24) */
const held = async (h: Harness, title: string, body: string) =>
  (await (await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title, body }) })).json()).article.id as string;

/**
 * AI 翻譯 and AI 生成 with OpenAI as well as Claude (Gemini was taken out 2026-11-25): a key for each provider on 設定 (how a key is tried and kept
 * is scenario ai-keys'), each feature choosing its own provider and model, and the answers coming from that provider.
 * The server talks to fake OpenAI and Claude APIs (web/e2e/fake-*.ts), never the real ones.
 */
export async function run(h: Harness) {
  const page = await h.newPage({ loggedIn: true });

  // 1. an OpenAI key: OpenAI takes it, and this browser keeps it
  await keepAiKeys(h, page, { openai: FAKE_OPENAI_KEY });
  equal((await vaultContents(page)).includes("key:openai"), true, "this browser keeps it");

  // 2. no Gemini anywhere on 設定 › AI (taken out 2026-11-25): no key to set, no model to choose
  await page.goto(`${h.baseUrl}/settings/ai`);
  await visible(page.getByLabel("翻譯的模型", { exact: true }));
  equal(await page.getByRole("button", { name: "設定 Gemini API key" }).count(), 0, "no Gemini key to set");
  equal(await page.locator("optgroup[label^='Gemini'], option[value^='google/'], option[value^='gemini']").count(), 0, "no Gemini model to choose");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ai-providers-settings.png`, fullPage: true });

  // 5. 翻譯 on a provider with no key, though another provider's is here: the reader says to set one
  await choose(h, page, "翻譯", "anthropic/claude-haiku-5-5");
  const plain = await held(h, "Plain", "Hello there.");
  await page.goto(`${h.baseUrl}/inbox/read/${plain}`);
  await page.getByRole("button", { name: "翻譯", exact: true }).click();
  await visible(page.getByRole("alert").getByText("這台裝置還沒設 key", { exact: false }));
  equal([h.claude.requests.length, h.openai.requests.length], [0, 0], "nothing is asked without the chosen provider's key");

  // 3. 翻譯 with GPT
  await choose(h, page, "翻譯", "openai/gpt-6.1-sol");
  await translate(h, page, plain, "Plain");
  const toOpenAi = h.openai.requests.filter((r) => String(r.instructions).includes("Traditional Chinese"));
  equal(toOpenAi.length > 0 && toOpenAi.every((r) => r.model === "gpt-6.1-sol"), true, "OpenAI translated it, with the model chosen");

  // 4. 翻譯 with GPT: code, a mention and an address come back as they were
  const S = await createSpace(h, "讀書會");
  await choose(h, page, "翻譯", "openai/gpt-6-astra");
  const before4 = h.openai.requests.length;
  const rich = await held(h, "Rich", `## Notes\n\nSee \`code\`, [[${S}|讀書會]] and https://example.com/x.`);
  await translate(h, page, rich, "Rich");
  const done = await (await h.api(`/api/inbox/${rich}`)).json(); // the translation replaced it
  equal(done.body.includes("`code`") && done.body.includes(`[[${S}|讀書會]]`) && done.body.includes("https://example.com/x"), true, "the protected pieces came back");
  const toGpt = h.openai.requests.slice(before4).filter((r) => String(r.instructions).includes("Traditional Chinese"));
  equal(toGpt.length > 0 && toGpt.every((r) => r.model === "gpt-6-astra"), true, "GPT translated it, with the model chosen");
  equal(JSON.stringify(toGpt).includes("https://example.com"), false, "addresses are kept out of what is sent");

  // 6. AI 生成 with GPT on a whiteboard: a sticky note and an arrow, written on the server and shown
  await choose(h, page, "AI 生成", "openai/gpt-6-astra");
  const G = await createSpace(h, "GPT 白板");
  await openSpace(h, page, G);
  await tell(page, script({ name: "add_to_space", input: { items: [
    { type: "sticky", ref: "a", text: "GPT 的卡", x: 0, y: 0 },
    { type: "sticky", ref: "b", text: "另一張", x: 400, y: 0 },
    { type: "arrow", from: "a", to: "b" },
  ] } }));
  // (a proposal first, 2026-12-02: GPT's too)
  equal((await live(h, G)).length, 0, "nothing written before 套用");
  await applyProposal(page);
  await eventually(async () => (await live(h, G)).map((e) => (e.kind === "sticky" ? e.text : (e.data as { type: string }).type)).sort(),
    ["GPT 的卡", "另一張", "arrow"].sort(), "the two cards and the arrow written");
  for (const text of ["GPT 的卡", "另一張"]) await visible(page.locator(".excalidraw .card", { hasText: text }));
  equal(h.openai.requests.filter(isAgent).at(-1).model, "gpt-6-astra", "OpenAI was asked, with the model chosen");

  // 7. AI 生成 with GPT: the image sent along, kept, and an SVG it drew, both put on the whiteboard
  const I = await createSpace(h, "GPT 圖片白板");
  const png = await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 40, g: 120, b: 200 } } }).png().toBuffer();
  await openSpace(h, page, I);
  await tell(page, script(
    { name: "save_attachment", input: { index: 1 } },
    { name: "draw_svg", input: { svg: "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 60'><rect width='100' height='60' fill='#48c'/></svg>" } },
    { name: "add_to_space", input: { items: [{ type: "image", image: "$1.fileId", x: 0, y: 0 }, { type: "image", image: "$2.fileId", x: 700, y: 0 }] } },
  ), [{ name: "照片.png", mimeType: "image/png", buffer: png }]);
  await applyProposal(page);
  const sent = h.openai.requests.filter(isAgent).find((r) => JSON.stringify(r.input).includes("input_image"));
  equal(!!sent, true, "the image went to GPT");
  await eventually(async () => (await live(h, I)).filter((e) => e.kind === "image").length, 2, "the image and the SVG on the whiteboard");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ai-providers-gpt-images.png` });

  // 8. each its own: 翻譯 with Claude while AI 生成 stays on GPT
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  await choose(h, page, "翻譯", "anthropic/claude-haiku-5-5");
  const counts = (): [number, number] => [h.claude.requests.length, h.openai.requests.length];
  const [claude0, openai0] = counts();
  await translate(h, page, await held(h, "Third", "Once more."), "Third");
  equal(h.claude.requests.length > claude0 && h.openai.requests.length === openai0, true, "only Claude translated");
  const [claude1, openai1] = counts();
  await openSpace(h, page, I);
  await tell(page, script({ name: "add_to_space", input: { items: [{ type: "sticky", text: "還是 GPT", x: 0, y: 600 }] } }));
  equal(h.openai.requests.length > openai1 && h.claude.requests.length === claude1, true, "only GPT answered AI 生成");
  equal((await (await h.api("/api/settings/agent")).json()).provider, "openai", "AI 生成's choice untouched by 翻譯's");

  // 9. AI 生成 with GPT on an article: the image, PDF and text file attached go as GPT's own parts, and it edits
  await choose(h, page, "AI 生成", "openai/gpt-6.1-sol");
  const [claude2, openai2] = counts();
  const fourth = await article(h, "Fourth", "這一段要改寫。");
  await openArticle(h, page, fourth);
  await tell(page, script({ name: "edit_article", input: { edits: [{ old: "這一段要改寫。", new: "GPT 改寫的一段。" }] } }), [
    { name: "a.png", mimeType: "image/png", buffer: await sharp({ create: { width: 60, height: 40, channels: 3, background: "#2f9e44" } }).png().toBuffer() },
    { name: "b.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") },
    { name: "c.txt", mimeType: "text/plain", buffer: Buffer.from("文字檔的內容") },
  ]);
  // on an article it proposes: written once 套用 is pressed
  equal((await (await h.api(`/api/articles/${fourth}`)).json()).body, "這一段要改寫。", "only proposed");
  await (await proposalCard(page)).getByRole("button", { name: "套用", exact: true }).click();
  await eventually(async () => (await (await h.api(`/api/articles/${fourth}`)).json()).body, "GPT 改寫的一段。", "edited on the server");
  equal(h.openai.requests.length > openai2 && h.claude.requests.length === claude2, true, "GPT answered");
  const first = h.openai.requests.slice(openai2).find(isAgent);
  equal(first.model, "gpt-6.1-sol", "with the model chosen");
  const parts = first.input.find((m: any) => Array.isArray(m.content)).content.map((c: any) => c.type);
  equal(parts, ["input_image", "input_file", "input_text"], "the files went to GPT as its own parts");
  equal((await (await h.api("/api/settings/ai")).json()).provider, "anthropic", "翻譯's choice untouched by AI 生成's");

  // 16. a picture drawn by GPT Image Sunburst, chosen on 設定 › AI apart from AI 生成's model
  await page.goto(`${h.baseUrl}/settings/ai`);
  await page.getByLabel("生圖的模型", { exact: true }).selectOption("gpt-image-2.6-sunburst");
  await eventually(async () => (await (await h.api("/api/settings/image")).json()).model, "gpt-image-2.6-sunburst", "pictures by Sunburst");
  const sixth = await article(h, "Sixth", "有圖的一段。");
  await openArticle(h, page, sixth);
  const drawn5 = h.openai.images.length;
  await tell(page, script({ name: "generate_image", input: { prompt: "藍色的海" } }, { name: "insert_in_article", input: { text: "$1.markdown" } }));
  equal(h.openai.images.length, drawn5 + 1, "GPT Image drew it");
  await (await proposalCard(page)).getByRole("button", { name: "套用", exact: true }).click();
  equal(h.openai.images.at(-1).model, "gpt-image-2.6-sunburst", "with the model chosen");
  await eventually(async () => /!\[藍色的海\]\(\/api\/files\//.test((await (await h.api(`/api/articles/${sixth}`)).json()).body), true, "GPT's picture in the article");

  // 17. Cloudflare Workers AI (生圖 only, 2026-11-30): an Account ID and an API Token, tried by Cloudflare first
  await page.goto(`${h.baseUrl}/settings/ai`);
  const images = page.getByLabel("生圖的模型", { exact: true });
  equal(await images.locator("optgroup").nth(1).getAttribute("label"), "Cloudflare（還沒設 key）", "the picture models say Cloudflare has no key");
  equal(await page.getByLabel("AI 生成的模型", { exact: true }).locator('optgroup[label^="Cloudflare"]').count(), 0, "AI 生成 has no Cloudflare");
  equal(await page.getByLabel("翻譯的模型", { exact: true }).locator('optgroup[label^="Cloudflare"]').count(), 0, "nor 翻譯");
  const cfKeys = h.cloudflare.runs.length;
  await page.getByRole("button", { name: "設定 Cloudflare API Token" }).click();
  await page.getByLabel("Account ID", { exact: true }).fill(FAKE_CLOUDFLARE_ACCOUNT);
  await page.getByLabel("API Token", { exact: true }).fill("cf-e2e-wrong-token-00000000009");
  await page.getByRole("button", { name: "儲存 Cloudflare API Token" }).click();
  await visible(page.getByRole("alert").getByText("這個 Cloudflare API Token 不能用。"));
  equal((await vaultContents(page)).includes("key:cloudflare"), false, "a token Cloudflare refused is not kept");
  await page.getByLabel("API Token", { exact: true }).fill(FAKE_CLOUDFLARE_TOKEN);
  await page.getByRole("button", { name: "儲存 Cloudflare API Token" }).click();
  await visible(page.getByRole("status").getByText("Cloudflare API Token 可以用，已存好。"));
  await visible(page.getByText(`…${FAKE_CLOUDFLARE_KEY.slice(-4)}`));
  equal((await vaultContents(page)).includes("key:cloudflare"), true, "this browser keeps it");
  equal(h.cloudflare.runs.length, cfKeys, "trying the key draws nothing");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ai-providers-cloudflare-key.png`, fullPage: true });

  // 18. Stable Diffusion XL chosen, and still chosen after a reload; then the key taken away
  equal(await images.locator("optgroup").nth(1).getAttribute("label"), "Cloudflare", "Cloudflare has a key now");
  await images.selectOption("@cf/stabilityai/stable-diffusion-xl-base-1.0");
  await eventually(async () => (await (await h.api("/api/settings/image")).json()).model, "@cf/stabilityai/stable-diffusion-xl-base-1.0", "pictures by SDXL");
  await page.reload();
  await visible(page.getByLabel("生圖的模型", { exact: true }));
  equal(await page.getByLabel("生圖的模型", { exact: true }).inputValue(), "@cf/stabilityai/stable-diffusion-xl-base-1.0", "SDXL is still chosen");
  const asking = nextDialog(page);
  await page.getByRole("button", { name: "拿掉 Cloudflare API Token" }).click();
  equal(await asking, "confirm", "拿掉 asks first");
  await visible(page.getByRole("button", { name: "設定 Cloudflare API Token" }));
  equal((await vaultContents(page)).includes("key:cloudflare"), false, "the key is gone from this browser");
  await visible(page.getByText("這個瀏覽器還沒設 Cloudflare API Token，先在上面設定"));
  // back to the picture model the scenarios after this one expect
  await page.getByLabel("生圖的模型", { exact: true }).selectOption("gpt-image-2.6-sunburst");
  await eventually(async () => (await (await h.api("/api/settings/image")).json()).model, "gpt-image-2.6-sunburst", "pictures by Sunburst again");
}
