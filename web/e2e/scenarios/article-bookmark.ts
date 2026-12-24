import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import type { Page } from "playwright-core";
import { equal, eventually, visible } from "../assert";
import type { Harness } from "../harness";
import { TO_END } from "../keys";

const SHOTS = process.env.E2E_SHOTS;
const TITLE = "帕斯卡的賭注 - 測試百科";
const DESCRIPTION = "論證認為，理性的個人應該相信上帝存在，並依此生活。";

/**
 * 文章的書籤 (2026-11-22): an address pasted on an empty line can be a text link or a card with the page's picture,
 * title and description, kept in the markdown; it opens the page in a new tab, can go back to a link, and fits a phone
 */
export async function run(h: Harness) {
  const picture = await sharp({ create: { width: 600, height: 375, channels: 3, background: "#58a" } }).png().toBuffer();
  const site = createServer((req, res) => {
    const origin = `http://${req.headers.host}`;
    if (req.url === "/wager") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(`<!doctype html><html><head><title>標籤標題</title><meta property="og:title" content="${TITLE}">
        <meta property="og:description" content="${DESCRIPTION}"><meta property="og:image" content="${origin}/wager.png"></head>
        <body><h1>帕斯卡</h1></body></html>`);
    }
    if (req.url === "/wager.png") {
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(picture);
    }
    if (req.url === "/plain") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end("<!doctype html><html><head><title>普通的頁</title></head><body>普通</body></html>");
    }
    res.writeHead(404);
    res.end();
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  const origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  try {
    await scenario(h, origin);
  } finally {
    site.close();
  }
}

async function scenario(h: Harness, origin: string) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const bodyOf = async (id: string) => (await json(`/api/articles/${id}`)).body as string;
  const article = (await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "有書籤的文章", body: "第一段" }) })).id as string;
  const WAGER = `${origin}/wager`;

  // 1. an address pasted on an empty line: 書籤 makes it a card with the page's picture, title and description
  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/read/${article}`);
  await edit(owner);
  const editor = owner.locator(".article-body-editing .ProseMirror");
  await newLine(owner);
  await paste(owner, WAGER);
  const offer = owner.getByRole("group", { name: "貼上的網址" });
  await visible(offer);
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/article-bookmark-offer.png` });
  await offer.getByRole("button", { name: "書籤" }).click();
  const card = editor.locator(".bookmark-edit").first();
  await visible(card.locator(".bookmark-title", { hasText: TITLE }));
  await eventually(async () => card.getAttribute("aria-busy"), "false", "the page read");
  await visible(card.locator(".bookmark-desc", { hasText: DESCRIPTION }));
  await visible(card.locator('img[src^="/api/files/"]'));
  await editor.press("ControlOrMeta+s");
  await visible(owner.getByRole("status").getByText("已存到伺服器"));
  const saved = await bodyOf(article);
  const quote = new RegExp(`^> \\[!BOOKMARK\\] ${WAGER.replace(/[./]/g, "\\$&")}\\n> !\\[\\]\\(/api/files/[A-Za-z0-9_-]{22}/display\\)\\n> \\*\\*帕斯卡的賭注 - 測試百科\\*\\*\\n> ${DESCRIPTION}$`, "m");
  equal(quote.test(saved), true, `the bookmark kept as a quote in the markdown: ${saved}`);
  await owner.getByRole("button", { name: "完成" }).click();
  await owner.reload();
  const shown = owner.locator(".article-read a.bookmark");
  await visible(shown.locator(".bookmark-title", { hasText: TITLE }));
  await visible(shown.locator(".bookmark-desc", { hasText: DESCRIPTION }));
  await visible(shown.locator(".bookmark-url", { hasText: WAGER }));
  await eventually(async () => shown.locator("img").evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), true, "the bookmark's picture loaded");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/article-bookmark-reader.png` });

  // 3. the card opens the page in a new tab
  const [tab] = await Promise.all([owner.context().waitForEvent("page"), shown.click()]);
  await tab.waitForLoadState();
  equal(tab.url(), WAGER, "the bookmark's page, in a new tab");
  equal(owner.url(), `${h.baseUrl}/read/${article}`, "the article stays open");
  await tab.close();

  // 2. 文字連結 keeps the pasted address an ordinary link, as before
  await edit(owner);
  await newLine(owner);
  await paste(owner, `${origin}/plain`);
  await offer.getByRole("button", { name: "文字連結" }).click();
  await eventually(async () => offer.count(), 0, "the offer gone");
  equal(await editor.locator(".bookmark-edit").count(), 1, "no new bookmark");
  await visible(editor.locator(`a[href="${origin}/plain"]`));
  // typing after a paste takes the offer away too
  await newLine(owner);
  await paste(owner, `${origin}/plain?again`);
  await visible(offer);
  await owner.keyboard.type("字");
  await eventually(async () => offer.count(), 0, "the offer gone once typing goes on");
  await editor.press("ControlOrMeta+s");
  await visible(owner.getByRole("status").getByText("已存到伺服器"));
  const linked = await bodyOf(article);
  equal(linked.includes(`[${origin}/plain](${origin}/plain)`), true, `an ordinary link: ${linked}`);
  equal((linked.match(/\[!BOOKMARK\]/g) ?? []).length, 1, "one bookmark");

  // 4. a page that cannot be read is a bookmark of its address alone (here from the toolbar's link box)
  const MISSING = `${origin}/missing`;
  await newLine(owner);
  await owner.getByRole("button", { name: "連結", exact: true }).click();
  await owner.getByRole("textbox", { name: "網址" }).fill(MISSING);
  await owner.locator(".link-pop").getByRole("button", { name: "書籤" }).click();
  const bare = editor.locator(".bookmark-edit").nth(1);
  await visible(bare.locator(".bookmark-title", { hasText: MISSING }));
  await eventually(async () => bare.getAttribute("aria-busy"), "false", "the missing page tried");
  equal(await bare.locator("img").count(), 0, "no picture");
  // the editor goes on as ever
  await owner.keyboard.press(TO_END);
  await owner.keyboard.type("最後一段");
  await editor.press("ControlOrMeta+s");
  await visible(owner.getByRole("status").getByText("已存到伺服器"));
  equal((await bodyOf(article)).includes(`> [!BOOKMARK] ${MISSING}\n\n`), true, "the bare bookmark saved");

  // 5. a bookmark back to a text link; one removed, and undone
  await bare.hover();
  await bare.getByRole("button", { name: "轉成文字連結" }).click();
  await visible(editor.locator(`a[href="${MISSING}"]`, { hasText: MISSING }));
  equal(await editor.locator(".bookmark-edit").count(), 1, "one bookmark left");
  await card.hover();
  await card.getByRole("button", { name: "移除" }).click();
  await eventually(async () => editor.locator(".bookmark-edit").count(), 0, "the bookmark removed");
  await editor.press("ControlOrMeta+z");
  await visible(editor.locator(".bookmark-edit .bookmark-title", { hasText: TITLE }));
  await editor.press("ControlOrMeta+s");
  await visible(owner.getByRole("status").getByText("已存到伺服器"));
  const final = await bodyOf(article);
  equal((final.match(/\[!BOOKMARK\]/g) ?? []).length, 1, `one bookmark, back: ${final}`);
  equal(final.includes(`[${MISSING}](${MISSING})`), true, "the other a link");
  await owner.getByRole("button", { name: "完成" }).click();

  // 6. on a phone the picture goes on top, and the page does not scroll sideways
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/read/${article}`);
  const small = phone.locator(".article-read a.bookmark");
  await visible(small.locator(".bookmark-title", { hasText: TITLE }));
  equal(await small.evaluate((el) => getComputedStyle(el).flexDirection), "column", "picture on top");
  const [pic, text] = await Promise.all([small.locator(".bookmark-image").boundingBox(), small.locator(".bookmark-text").boundingBox()]);
  equal(pic!.y + pic!.height <= text!.y + 1, true, "the picture above the words");
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/article-bookmark-phone.png` });
}

async function edit(page: Page) {
  await page.getByRole("button", { name: "編輯", exact: true }).click();
  await visible(page.getByRole("textbox", { name: "標題" }));
}

/** an empty line at the end of the article */
async function newLine(page: Page) {
  const editor = page.locator(".article-body-editing .ProseMirror");
  // (on the first line's words, never on a bookmark: clicking one selects it)
  await editor.locator("> p", { hasText: "第一段" }).click({ position: { x: 4, y: 4 } });
  // a key pressed before the editor has the focus is lost (seen on a busy machine)
  await eventually(() => editor.evaluate((el) => el.contains(document.activeElement)), true, "the editor has the focus");
  await page.keyboard.press(TO_END);
  // the editor reads where the cursor went a moment after the key (TipTap keeps the editor on its element)
  await eventually(async () => editor.evaluate((el: any) => el.editor.state.selection.from === el.editor.state.doc.content.size - 1), true, "the cursor at the end");
  await page.keyboard.press("Enter");
}

/** pastes words as text, as a browser does */
async function paste(page: Page, text: string) {
  await page.locator(".article-body-editing .ProseMirror").evaluate((el, t) => {
    const data = new DataTransfer();
    data.setData("text/plain", t);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}
