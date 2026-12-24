import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, embed, fakeThirdParties, getElements, putElements } from "../fixtures";

const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90";
const PAGE = "https://example.org/review";
const SITES = { "https://example.org": "<h1>書評頁</h1>" };
const embeds = async (h: Harness, s: string) =>
  (await getElements(h, s)).filter((e) => e.kind === "embed").map((e) => e.text).sort();

async function addWithDialog(page: Page, url: string, title: string) {
  await page.getByRole("button", { name: "嵌入網頁或影片" }).click();
  await page.getByRole("textbox", { name: "網址" }).fill(url);
  if (title) await page.getByRole("textbox", { name: "標題（選填）" }).fill(title);
  await page.getByRole("button", { name: "加入" }).click();
  await gone(page.locator(".modal"));
}

export async function run(h: Harness) {
  const S = await createSpace(h, "嵌入書");
  const page = await h.newPage({ loggedIn: true });
  await fakeThirdParties(page, SITES);
  await page.goto(`${h.baseUrl}/s/${S}`);
  await visible(page.getByRole("button", { name: "新增便利貼" }));

  // 1. a video from the toolbar: saved, and only a thumbnail until played
  await addWithDialog(page, VIDEO, "作者訪談");
  await eventually(() => embeds(h, S), [`作者訪談\n${new URL(VIDEO).href}`], "video saved");
  const video = page.locator(".embed.youtube");
  await visible(video.locator("img"));
  equal(await page.locator("iframe").count(), 0, "no player before playing");
  await video.getByRole("button", { name: "播放" }).click();
  const player = video.locator("iframe");
  await visible(player);
  equal(await player.getAttribute("src"), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&start=90", "player src");
  await visible(page.frameLocator(".embed.youtube iframe").getByText("假的播放器"));

  // 2. a link that cannot be embedded is explained, not added
  await page.getByRole("button", { name: "嵌入網頁或影片" }).click();
  await page.getByRole("textbox", { name: "網址" }).fill("javascript:alert(1)");
  await page.getByRole("button", { name: "加入" }).click();
  await visible(page.getByRole("alert").filter({ hasText: "http" }));
  await page.getByRole("button", { name: "取消" }).click();

  // 3. a web page: a link card that expands into the live page and back
  await page.mouse.wheel(0, 600);
  await addWithDialog(page, PAGE, "");
  const card = page.locator(".embed.web");
  await visible(card.getByText("example.org").first());
  equal(await card.getByRole("link", { name: "開新分頁" }).getAttribute("href"), PAGE, "open link");
  await card.getByRole("button", { name: "展開" }).click();
  await visible(page.frameLocator(".embed.web iframe").getByText("書評頁"));
  await visible(card.getByText(/不允許嵌入/));
  await card.getByRole("button", { name: "收起" }).click();
  await gone(card.locator("iframe"));

  // 4. the selected embed's title is editable and searchable
  await page.getByRole("textbox", { name: "嵌入標題" }).fill("一篇書評");
  await page.keyboard.press("Enter");
  await eventually(() => embeds(h, S), [`一篇書評\n${PAGE}`, `作者訪談\n${new URL(VIDEO).href}`], "title saved");
  const search = await h.newPage({ loggedIn: true });
  await search.goto(`${h.baseUrl}/search?q=${encodeURIComponent("書評")}`);
  await visible(search.locator(".hit", { hasText: "一篇書評" }).getByText("嵌入"));

  // 5. a reload opens nothing until asked
  await page.reload();
  await visible(page.locator(".embed.youtube img"));
  await visible(page.locator(".embed.web").getByText("一篇書評"));
  equal(await page.locator("iframe").count(), 0, "no frames after reload");

  // 6. pasting a link onto the canvas embeds it
  {
    const P = await createSpace(h, "貼上書");
    const paster = await h.newPage({ loggedIn: true });
    await fakeThirdParties(paster);
    await paster.goto(`${h.baseUrl}/s/${P}`);
    await visible(paster.getByRole("button", { name: "新增便利貼" }));
    await paster.mouse.click(700, 450);
    await paster.evaluate((text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
    }, "https://youtu.be/dQw4w9WgXcQ");
    await eventually(() => embeds(h, P), ["https://youtu.be/dQw4w9WgXcQ"], "pasted link saved as an embed");
    await visible(paster.locator(".embed.youtube img"));
  }

  await notCards(h);
}

/** embeds are not cards (2026-12-10, Paul): never put into another board, never offered after [[ */
async function notCards(h: Harness) {
  const A = await createSpace(h, "靈感");
  const B = await createSpace(h, "讀書會");
  const talk = embed(PAGE, "發明原則的演講", { x: 0, y: 0 });
  await putElements(h, A, [talk]);
  await putElements(h, B, [card("sticky", "筆記", { x: 0, y: 0 })]);
  equal((await h.api(`/api/spaces/${B}/cards`, { method: "POST", body: JSON.stringify({ from: talk.id }) })).status, 404, "an embed cannot be put into another board");
  const page = await h.newPage({ loggedIn: true });
  await fakeThirdParties(page, SITES);
  await page.goto(`${h.baseUrl}/s/${B}`);
  await page.locator(".excalidraw").waitFor();

  // 8. B's search finds A's embed, with no 加到這個白板 (a sticky still has it)
  await putElements(h, A, [card("sticky", "發明原則的筆記", { x: 400, y: 0 })]);
  await page.locator(".canvas-nav").getByRole("button", { name: "搜尋" }).click();
  await page.getByRole("searchbox", { name: "搜尋", exact: true }).fill("發明原則");
  const dialog = page.getByRole("dialog", { name: "搜尋" });
  const embedHit = dialog.locator(".hit-list li", { hasText: "發明原則的演講" });
  await visible(embedHit);
  await visible(dialog.locator(".hit-list li", { hasText: "發明原則的筆記" }).getByRole("button", { name: "加到這個白板" }));
  equal(await embedHit.getByRole("button", { name: "加到這個白板" }).count(), 0, "no 加到這個白板 for an embed");
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/embeds-search.png` });
  await page.keyboard.press("Escape");
  await gone(dialog);

  // 9. [[ in a sticky offers no embed; a mention of one written before still opens it
  const box = (await page.locator(".card", { hasText: "筆記" }).first().boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() => !!document.activeElement?.closest(".card-editor .tiptap"), undefined, { timeout: 5000 });
  await page.keyboard.press("End");
  await page.keyboard.type(" [[發明原則");
  const menu = page.locator(".mention-menu");
  await visible(menu.locator(".mention-menu-item", { hasText: "發明原則的筆記" }));
  equal(await menu.locator(".mention-menu-item", { hasText: "發明原則的演講" }).count(), 0, "no embed after [[");
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/embeds-mention.png` });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const older = card("sticky", `之前寫的 [[${talk.id}|那場演講]]`, { x: 0, y: 400 });
  await putElements(h, B, [older]);
  await page.reload();
  await page.locator(".card", { hasText: "之前寫的" }).locator(".mention").click();
  await eventually(async () => new URL(page.url()).pathname, `/s/${A}`, "the old mention opens the embed's board");
}
