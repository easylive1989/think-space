import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import type { Harness } from "../harness";
import { caretToEnd } from "../keys";

const SHOTS = process.env.E2E_SHOTS;
const FILE_IN_BODY = /\/api\/files\/([A-Za-z0-9_-]{22})\/display/g;

const frame = (background: string) => sharp({ create: { width: 160, height: 90, channels: 3, background } }).raw().toBuffer();

/** images uploaded into an article: kept through edits, a GIF still moves (a visitor never gets them: scenario privacy) */
export async function run(h: Harness) {
  const dir = mkdtempSync(join(tmpdir(), "e2e-article-images-"));
  const png = join(dir, "screenshot.png");
  writeFileSync(png, await sharp({ create: { width: 640, height: 360, channels: 3, background: "#48c" } }).png().toBuffer());
  const gif = join(dir, "animation.gif");
  writeFileSync(gif, await sharp(Buffer.concat([await frame("#f00"), await frame("#0f0"), await frame("#00f")]),
    { raw: { width: 160, height: 270, channels: 3, pageHeight: 90 } }).gif({ delay: [200, 200, 200] }).toBuffer());

  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const fileIds = async (id: string) => [...((await json(`/api/articles/${id}`)).body as string).matchAll(FILE_IN_BODY)].map((m) => m[1]!);
  const article = (await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "有圖的文章", body: "第一段" }) })).id as string;

  // 1. the owner adds a picture in the editor: 圖片／影片 on the toolbar opens the file chooser, the picture chosen
  // is saved into the markdown, shown after a reload
  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/read/${article}`);
  await edit(owner);
  await owner.locator(".article-body-editing .ProseMirror").click();
  await owner.keyboard.press("End");
  await owner.keyboard.press("Enter");
  const [chooser] = await Promise.all([owner.waitForEvent("filechooser"),
    owner.getByRole("toolbar", { name: "格式" }).getByRole("button", { name: "圖片／影片", exact: true }).click()]);
  await chooser.setFiles(png);
  await visible(owner.locator('.article-body-editing .ProseMirror img[src^="/api/files/"]'));
  // typing only keeps a draft on this device; Ctrl/⌘ S sends it
  await owner.locator(".article-body-editing .ProseMirror").press("ControlOrMeta+s");
  await visible(owner.getByRole("status").getByText("已存到伺服器"));
  await eventually(async () => (await fileIds(article)).length, 1, "the image in the saved markdown");
  const [pngId] = await fileIds(article);
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/article-images-editing.png` });
  await owner.getByRole("button", { name: "完成" }).click();
  await owner.reload();
  await loaded(owner, `/api/files/${pngId}/display`);

  // pasted pictures go in the same way
  await edit(owner);
  await owner.locator(".article-body-editing .ProseMirror").click();
  await caretToEnd(owner, owner.locator(".article-body-editing .ProseMirror"));
  const bytes = (await sharp({ create: { width: 200, height: 120, channels: 3, background: "#c84" } }).png().toBuffer()).toString("base64");
  await owner.locator(".article-body-editing .ProseMirror").evaluate((el, b64) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], "pasted.png", { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, bytes);
  await visible(owner.locator('.article-body-editing .ProseMirror img[src^="/api/files/"]').nth(1));
  await owner.locator(".article-body-editing .ProseMirror").press("ControlOrMeta+s");
  await eventually(async () => (await fileIds(article)).length, 2, "the pasted image in the saved markdown");

  // 2. typing elsewhere in the article keeps its images
  await owner.locator(".article-body-editing .ProseMirror p", { hasText: "第一段" }).click();
  await owner.keyboard.press("End");
  await owner.keyboard.type("，後來補上的字");
  // typing only keeps a draft on this device; Ctrl/⌘ S sends it
  await owner.locator(".article-body-editing .ProseMirror").press("ControlOrMeta+s");
  await visible(owner.getByRole("status").getByText("已存到伺服器"));
  await eventually(async () => ((await json(`/api/articles/${article}`)).body as string).includes("後來補上的字"), true, "the typed words saved");
  equal((await fileIds(article)).length, 2, "images kept through an edit");
  await owner.getByRole("button", { name: "完成" }).click();

  // 3. an animated GIF stays animated
  await edit(owner);
  await owner.locator(".article-body-editing .ProseMirror").click();
  await caretToEnd(owner, owner.locator(".article-body-editing .ProseMirror"));
  await owner.locator('input[aria-label="上傳圖片或影片"]').setInputFiles(gif);
  await visible(owner.locator('.article-body-editing .ProseMirror img[src^="/api/files/"]').nth(2));
  await owner.locator(".article-body-editing .ProseMirror").press("ControlOrMeta+s");
  await eventually(async () => (await fileIds(article)).length, 3, "the GIF in the saved markdown");
  const frames = [];
  for (const id of await fileIds(article)) {
    const shown = Buffer.from(await (await h.api(`/api/files/${id}/display`)).arrayBuffer());
    frames.push((await sharp(shown, { pages: -1 }).metadata()).pages ?? 1);
  }
  equal(frames.sort(), [1, 1, 3], "frames of the stored images: the GIF's are all kept");
  await owner.getByRole("button", { name: "完成" }).click();

  // 完成 pressed while a picture is still on its way: it waits, and the picture is in the article
  await edit(owner);
  await owner.route("**/api/files", async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
  await owner.locator('input[aria-label="上傳圖片或影片"]').setInputFiles(png);
  await visible(owner.getByRole("status").getByText("上傳中"));
  await owner.getByRole("button", { name: "完成" }).click();
  await gone(owner.getByRole("textbox", { name: "標題" }));
  equal((await fileIds(article)).length, 4, "the picture 完成 waited for is saved");
}

async function edit(page: Page) {
  await page.getByRole("button", { name: "編輯", exact: true }).click();
  await visible(page.getByRole("textbox", { name: "標題" }));
}

/** the image at that address is on the page and has loaded */
async function loaded(page: Page, src: string) {
  const img = page.locator(`.article-read img[src="${src}"]`);
  await visible(img);
  await eventually(async () => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), true, `${src} loaded`);
}
