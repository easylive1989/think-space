import sharp from "sharp";
import type { Page } from "playwright-core";
import { equal, eventually, visible } from "../assert";
import { uploadImage } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/**
 * a picture in an article, read (文件, 收件匣): a click opens it over the whole screen, as the e-book's pictures do
 * (books/PictureZoom); Escape, a click beside it or ✕ puts it away, the article where it was. Not while editing, not a
 * picture that is a link.
 */
export async function run(h: Harness) {
  const png = (width: number, height: number, background: string) =>
    sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
  const big = await uploadImage(h, await png(2000, 1000, "#1971c2"), "image/png");
  const linked = await uploadImage(h, await png(200, 60, "#2f9e44"), "image/png");
  const filler = Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 段，讓文章長到要捲動。`).join("\n\n");
  const body = `${filler}\n\n![收件匣的截圖](/api/files/${big}/display)\n\n[![到別的地方](/api/files/${linked}/display)](/inbox)\n\n最後一段。`;
  const article = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "有截圖的文章", body }) })).json()).id as string;

  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/read/${article}`);
  const picture = owner.locator(`.article-body img[src="/api/files/${big}/display"]`);
  await visible(picture);
  await picture.scrollIntoViewIfNeeded();
  equal(await picture.evaluate((img) => getComputedStyle(img).cursor), "zoom-in", "the pointer over a picture is a magnifier");

  // 1. a click opens it large; Escape, a click beside it and ✕ each put it away, the article scrolled where it was
  const zoom = owner.getByRole("dialog", { name: "收件匣的截圖" });
  const open = async (what: string) => {
    await picture.click();
    await visible(zoom);
    await eventually(() => zoom.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth), 2000, `${what}: the picture itself, loaded`);
  };
  const scrolled = () => owner.evaluate(() => Math.round(document.querySelector(".article-body")!.getBoundingClientRect().top));
  const before = await scrolled();
  await open("a click");
  const box = (await zoom.locator("img").boundingBox())!;
  const viewport = owner.viewportSize()!;
  if (!(box.width > viewport.width * 0.6 || box.height > viewport.height * 0.6)) throw new Error(`the picture is shown ${box.width}×${box.height}, not large`);
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/article-picture-zoom.png` });
  await owner.keyboard.press("Escape");
  await gone(zoom);
  equal(await scrolled(), before, "Escape: the article where it was");
  await open("again");
  await owner.mouse.click(8, viewport.height - 8);
  await gone(zoom);
  equal(await scrolled(), before, "a click beside it: the article where it was");
  await open("once more");
  await zoom.getByRole("button", { name: "關閉" }).click();
  await gone(zoom);
  equal(await scrolled(), before, "✕: the article where it was");

  // 2. larger than the screen: a click on it shows it at its own size, another fits it again
  await open("to see it at its own size");
  // the button comes once the picture is laid out fitted: measured before that, it is still smaller
  await visible(zoom.getByRole("button", { name: "原始大小" }));
  const fitted = (await zoom.locator("img").boundingBox())!;
  await zoom.locator("img").click();
  await eventually(async () => Math.round((await zoom.locator("img").boundingBox())!.width), 2000, "a click: its own size");
  equal(await zoom.getByRole("button", { name: "原始大小" }).getAttribute("aria-pressed"), "true", "the button says so");
  await zoom.locator("img").click();
  await eventually(async () => Math.round((await zoom.locator("img").boundingBox())!.width), Math.round(fitted.width), "another click: fitted again");
  await owner.keyboard.press("Escape");
  await gone(zoom);

  // 3. a picture that is a link goes where it leads, and opens nothing
  await owner.locator(`.article-body a img[src="/api/files/${linked}/display"]`).click();
  await owner.waitForURL(`${h.baseUrl}/inbox`);
  equal(await owner.getByRole("dialog").count(), 0, "the link's picture opens nothing");

  // 4. while editing, a click on a picture opens nothing
  await owner.goto(`${h.baseUrl}/read/${article}`);
  await owner.getByRole("button", { name: "編輯", exact: true }).click();
  const editing = owner.locator(`.article-body-editing .ProseMirror img[src="/api/files/${big}/display"]`);
  await visible(editing);
  await editing.click();
  await owner.waitForTimeout(400);
  equal(await zoom.count(), 0, "editing: a click on the picture opens nothing");
  await owner.getByRole("button", { name: "完成" }).click();

  // 5. an article read in the inbox: the same
  const inboxId = ((await (await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title: "收件匣裡有圖", body: `開頭。\n\n![收件匣的截圖](/api/files/${big}/display)`, source: "測試來源" }) })).json()) as { article: { id: string } }).article.id;
  await owner.goto(`${h.baseUrl}/inbox/read/${inboxId}`);
  await owner.locator(`.article-body img[src="/api/files/${big}/display"]`).click();
  await visible(zoom);
  await zoom.getByRole("button", { name: "關閉" }).click();
  await gone(zoom);

  // 6. on a phone, a tap opens it; ✕ puts it away
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/read/${article}`);
  const onPhone = phone.locator(`.article-body img[src="/api/files/${big}/display"]`);
  await visible(onPhone);
  await onPhone.scrollIntoViewIfNeeded();
  const pic = (await onPhone.boundingBox())!;
  await phone.touchscreen.tap(pic.x + pic.width / 2, pic.y + pic.height / 2);
  const phoneZoom = phone.getByRole("dialog", { name: "收件匣的截圖" });
  await visible(phoneZoom);
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/article-picture-zoom-phone.png` });
  await phoneZoom.getByRole("button", { name: "關閉" }).click();
  await gone(phoneZoom);
}

async function gone(dialog: ReturnType<Page["getByRole"]>) {
  await eventually(() => dialog.count(), 0, "the picture put away");
}
