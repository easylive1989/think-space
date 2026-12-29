import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, keepAiKeys, putElements } from "../fixtures";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { selectWords } from "../highlight-helpers";

/**
 * 全站快捷鍵 (docs/superpowers/specs/2026-12-05-keyboard-shortcuts-design.md): ? lists the keys, / searches, g and a
 * second key goes somewhere; never while typing or composing, never on a board or in a book; off on 設定 › 閱讀.
 */

const helpOf = (page: Page) => page.getByRole("dialog", { name: "快捷鍵" });
const path = (page: Page) => new URL(page.url()).pathname;
/** a press where nothing has the focus (the page itself) */
async function onPage(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
}
/** g then `to`, and the page it leads to */
async function go(page: Page, h: Harness, to: string, where: string) {
  await page.keyboard.press("g");
  await page.keyboard.press(to);
  await page.waitForURL(`${h.baseUrl}${where}`);
}
/** a keydown as an input method or another layout sends it, on the page */
type Press = { key: string; code: string; shiftKey?: boolean; isComposing?: boolean; keyCode?: number };
const press = (page: Page, init: Press) => page.evaluate((i: Press) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...i });
  if (i.keyCode !== undefined) Object.defineProperty(e, "keyCode", { value: i.keyCode });
  document.body.dispatchEvent(e);
}, init);

export async function run(h: Harness) {
  const json = async (p: string, init?: RequestInit) => (await h.api(p, init)).json();
  const article = (await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "鍵盤", body: "第一段" }) })).id as string;
  const board = await createSpace(h, "白板");
  await putElements(h, board, [card("sticky", "便利貼", { x: 0, y: 0 })]);
  const map = (await json("/api/spaces", { method: "POST", body: JSON.stringify({ name: "地圖", kind: "mindmap" }) })).id as string;

  const page = await h.newPage({ loggedIn: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  // 1. ? lists the keys: everywhere, and this page's; Escape closes it and the focus goes back where it was
  await page.goto(`${h.baseUrl}/inbox`);
  await visible(page.getByRole("heading", { name: "收件匣" }));
  const ribbonInbox = page.getByRole("navigation", { name: "功能列" }).getByRole("link", { name: /^收件匣/ });
  await ribbonInbox.focus();
  await page.keyboard.press("Shift+Slash");
  const help = helpOf(page);
  await visible(help);
  await visible(help.getByRole("heading", { name: "全站" }));
  await visible(help.getByText("前往文件"));
  await visible(help.locator("kbd", { hasText: "?" }));
  await page.keyboard.press("Escape");
  await gone(help);
  equal(await page.evaluate(() => document.activeElement?.getAttribute("data-area")), "inbox", "the focus is back on 收件匣");

  // 2. g and a second key goes to each area; g shows where it can go meanwhile
  await onPage(page);
  await page.keyboard.press("g");
  const hint = page.locator(".key-hint");
  await visible(hint);
  await visible(hint.getByText("文件"));
  await page.keyboard.press("d");
  await page.waitForURL(new RegExp(`${h.baseUrl}/read`));
  await gone(hint);
  await onPage(page);
  await go(page, h, "b", "/books");
  await go(page, h, "w", "/spaces");
  await go(page, h, "c", "/cards");
  await go(page, h, "s", "/settings");
  await onPage(page);
  await go(page, h, "i", "/inbox");

  // 3. g waits a while, no more; a key it does not know ends it
  await onPage(page);
  await page.keyboard.press("g");
  await page.waitForTimeout(2000);
  await page.keyboard.press("d");
  await page.waitForTimeout(300);
  equal(path(page), "/inbox", "g then a pause: no page change");
  await page.keyboard.press("g");
  await page.keyboard.press("x");
  await gone(hint);
  await page.keyboard.press("d");
  await page.waitForTimeout(300);
  equal(path(page), "/inbox", "g x then d: no page change");

  // 4. / opens the search box; in it, in 問 AI and in an article being edited the keys are only letters
  await page.keyboard.press("/");
  const search = page.getByRole("dialog", { name: "搜尋" });
  await visible(search);
  const box = page.getByRole("searchbox", { name: "搜尋", exact: true });
  await page.keyboard.type("gd?/");
  equal(await box.inputValue(), "gd?/", "typed in the search box");
  await page.keyboard.press("Escape");
  await gone(search);
  equal(path(page), "/inbox", "typing in the box went nowhere");
  await page.keyboard.press("Control+j");
  const ask = page.locator("dialog.ask-dialog");
  await visible(ask);
  await page.keyboard.type("gd?");
  await page.waitForTimeout(300);
  equal(path(page), "/inbox", "typing in 問 AI went nowhere");
  equal(await help.count(), 0, "no list of keys over 問 AI");
  await page.keyboard.press("Escape");
  await ask.waitFor({ state: "hidden" });
  await page.goto(`${h.baseUrl}/read/${article}`);
  await page.getByRole("button", { name: "編輯", exact: true }).click();
  const editor = page.locator(".article-body-editing .ProseMirror");
  await editor.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" gi?/");
  await visible(editor.getByText("第一段 gi?/"));
  equal(path(page), `/read/${article}`, "typing in the editor went nowhere");
  equal(await help.count(), 0, "no list of keys while typing");

  // 5. leaving the editor's box, g i goes, the draft saved on the way as any change of page does
  await onPage(page);
  await go(page, h, "i", "/inbox");
  await eventually(async () => (await json(`/api/articles/${article}`)).body, "第一段 gi?/", "the draft saved");

  // 6. an input method composing sends nothing; a layout that types 注音 is read by the key's place
  await press(page, { key: "g", code: "KeyG", isComposing: true });
  await press(page, { key: "d", code: "KeyD", isComposing: true });
  await press(page, { key: "Process", code: "KeyD", keyCode: 229 });
  await page.waitForTimeout(300);
  equal(path(page), "/inbox", "composing: no page change");
  await press(page, { key: "ㄕ", code: "KeyG" });
  await press(page, { key: "ㄎ", code: "KeyD" });
  await page.waitForURL(new RegExp(`${h.baseUrl}/read`));
  await press(page, { key: "？", code: "Slash", shiftKey: true });
  await visible(help);
  await page.keyboard.press("Escape");
  await gone(help);

  // 7. a board keeps its keys: Excalidraw's r is its rectangle, ? and g d do nothing of ours; a mind map types them
  await page.goto(`${h.baseUrl}/s/${board}`);
  await visible(page.locator(".card", { hasText: "便利貼" }));
  await page.locator(".excalidraw canvas").last().click({ position: { x: 600, y: 500 } });
  await page.keyboard.press("g");
  await page.keyboard.press("d");
  await page.waitForTimeout(300);
  equal(path(page), `/s/${board}`, "g d on a board: no page change");
  equal(await page.locator(".key-hint").count(), 0, "no g hint on a board");
  // (g is Excalidraw's colour picker)
  await page.keyboard.press("Escape");
  await page.locator(".excalidraw canvas").last().click({ position: { x: 600, y: 500 } });
  await page.keyboard.press("r");
  equal(await page.locator('input[data-testid="toolbar-rectangle"]').first().isChecked(), true, "r is still Excalidraw's rectangle");
  await page.keyboard.press("Escape");
  // ? is Excalidraw's own help there
  await page.keyboard.press("Shift+Slash");
  await page.waitForTimeout(300);
  equal(await help.count(), 0, "no list of ours on a board");
  await page.keyboard.press("Escape");
  // (typed before the editor's code has come, as on a slow line: every key is kept)
  await page.route(/\/NodeEditor-[\w-]+\.js$/, async (r) => { await new Promise((done) => setTimeout(done, 1500)); await r.continue().catch(() => {}); });
  await page.goto(`${h.baseUrl}/s/${map}`);
  await page.locator(".mind-node.centre").click();
  await page.keyboard.press("g");
  await page.keyboard.press("d");
  await page.waitForTimeout(300);
  equal(path(page), `/s/${map}`, "g d on a mind map: no page change");
  await visible(page.locator(".mind-node.centre .ProseMirror", { hasText: "gd" }));
  await page.keyboard.press("Escape");

  // 8. 設定 › 閱讀 turns the single keys off (on this device, past a reload); ⌘K still searches
  await page.goto(`${h.baseUrl}/settings/reading`);
  const toggle = page.getByRole("checkbox", { name: "單鍵快捷鍵" });
  equal(await toggle.isChecked(), true, "on at first");
  await toggle.uncheck();
  await page.reload();
  equal(await page.getByRole("checkbox", { name: "單鍵快捷鍵" }).isChecked(), false, "still off after a reload");
  await onPage(page);
  await page.keyboard.press("Shift+Slash");
  await page.keyboard.press("/");
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await page.waitForTimeout(300);
  equal(path(page), "/settings/reading", "off: g i goes nowhere");
  equal(await help.count(), 0, "off: no list of keys");
  equal(await search.count(), 0, "off: / opens nothing");
  await page.keyboard.press("Control+k");
  await visible(search);
  await page.keyboard.press("Escape");
  await page.getByRole("checkbox", { name: "單鍵快捷鍵" }).check();
  await onPage(page);
  await go(page, h, "i", "/inbox");

  // 9. a phone shows no hint of keys (a keyboard plugged in still works)
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/inbox`);
  await visible(phone.getByRole("heading", { name: "全部", level: 1 }));
  await phone.keyboard.press("g");
  await phone.waitForTimeout(200);
  equal(await phone.locator(".key-hint").isVisible().catch(() => false), false, "no g hint on a phone");
  await phone.keyboard.press("d");
  await phone.waitForURL(new RegExp(`${h.baseUrl}/read`));

  await inboxKeys(h);
  await docsKeys(h);
  equal(errors, [], "page errors");
}

/** Task 2: the inbox's keys act on the card with the focus; reading in the inbox, on that article */
async function inboxKeys(h: Harness) {
  const json = async (p: string, init?: RequestInit) => (await h.api(p, init)).json();
  const send = async (title: string) => (await json("/api/inbox/articles", { method: "POST",
    body: JSON.stringify({ title, body: `${title} 的內文`, sourceUrl: `https://example.com/${encodeURIComponent(title)}` }) })).article.id as string;
  for (const title of ["甲", "乙", "丙", "丁", "戊"]) await send(title);
  const waiting = async () => ((await json("/api/inbox")) as { title: string }[]).map((i) => i.title).sort();

  const page = await h.newPage({ loggedIn: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.context().route("https://example.com/**", (r) => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: "<p>原文</p>" }));
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  await page.goto(`${h.baseUrl}/inbox`);
  const items = page.locator(".inbox-list > .inbox-item");
  await eventually(() => items.count(), 5, "five waiting");
  const titles = await items.locator(".inbox-title").allInnerTexts();
  const focused = () => page.evaluate(() => document.activeElement?.closest(".inbox-item")?.querySelector(".inbox-title")?.textContent ?? null);
  await onPage(page);

  // 10. j j k: the second card, then the first; the card with the focus is marked
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  equal(await focused(), titles[1], "j j: the second card");
  await page.keyboard.press("k");
  equal(await focused(), titles[0], "k: back to the first");
  await visible(page.locator(".inbox-item:has(.inbox-title:focus-visible)"));

  // 11. s skips it, the focus goes on to the next card; z brings it back
  await page.keyboard.press("s");
  await eventually(() => items.count(), 4, "skipped one");
  await eventually(focused, titles[1], "the focus on the next card");
  // (out of the list at once; the server hears of it a moment later)
  await eventually(async () => (await waiting()).includes(titles[0]!), false, "skipped on the server");
  await page.keyboard.press("z");
  await eventually(() => items.count(), 5, "brought back");
  equal((await waiting()).includes(titles[0]!), true, "back on the server");

  // 12. e opens 放到文件 on the card with the focus; Enter puts it in 未分類
  const keptTitle = (await focused())!;
  await page.keyboard.press("e");
  const menu = page.getByRole("menu", { name: "放到文件" });
  await visible(menu);
  await page.keyboard.press("Enter");
  await eventually(() => items.count(), 4, "kept one");
  const docs = (await json("/api/articles")) as { title: string; folderId: string | null }[];
  equal(docs.some((a) => a.title === keptTitle && !a.folderId), true, "kept in 未分類");
  equal((await focused()) !== null, true, "the focus on a card after keeping");

  // 13. v opens the original in a new tab; o reads it in the inbox
  const now = (await focused())!;
  const [tab] = await Promise.all([page.context().waitForEvent("page"), page.keyboard.press("v")]);
  equal(tab.url(), `https://example.com/${encodeURIComponent(now)}`, "the original in a new tab");
  await tab.close();
  await page.bringToFront();

  // 14. t translates the card with the focus (a fake Claude)
  await page.keyboard.press("t");
  const card0 = page.locator(".inbox-item", { has: page.locator(".inbox-title", { hasText: `譯：${now}` }) });
  await visible(card0.getByRole("button", { name: "已翻譯" }));

  await card0.locator(".inbox-title").focus();
  await page.keyboard.press("o");
  await page.waitForURL(/\/inbox\/read\//);
  await visible(page.getByRole("heading", { name: `譯：${now}`, level: 1 }));

  // 15. reading in the inbox: s skips it (back to the inbox), e keeps it
  await onPage(page);
  await page.keyboard.press("s");
  await page.waitForURL(`${h.baseUrl}/inbox`);
  equal((await waiting()).includes(`譯：${now}`), false, "skipped while read");
  await items.first().locator(".inbox-title").click();
  await page.waitForURL(/\/inbox\/read\//);
  await visible(page.locator(".inbox-article-actions .keep-menu"));
  await onPage(page);
  await page.keyboard.press("e");
  await visible(page.getByRole("menu", { name: "放到文件" }));
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => u.pathname.startsWith("/read/"));
  const kept = decodeURIComponent(new URL(page.url()).pathname.slice("/read/".length));
  equal((await h.api(`/api/articles/${kept}`)).status, 200, "kept while read: an article of 文件");
  equal((await waiting()).length, 2, "two left waiting");
  equal(errors, [], "page errors in the inbox");
}

/** Task 3: an article's keys (edit, the columns, the panel beside, a new note); n on the board list */
async function docsKeys(h: Harness) {
  const json = async (p: string, init?: RequestInit) => (await h.api(p, init)).json();
  const folder = (await json("/api/folders", { method: "POST", body: JSON.stringify({ name: "鍵盤資料夾" }) })).id as string;
  const id = (await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "快捷鍵文章", body: "開頭", folderId: folder }) })).id as string;
  const page = await h.newPage({ loggedIn: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${h.baseUrl}/read/${id}`);
  await visible(page.locator(".article-read").getByText("開頭"));
  await onPage(page);

  // 16. e edits; in the editor e, n and p are letters; ⌘S saves
  await page.keyboard.press("e");
  const editor = page.locator(".article-body-editing .ProseMirror");
  await visible(editor);
  await editor.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" enp");
  await page.keyboard.press("Control+s");
  await eventually(async () => (await json(`/api/articles/${id}`)).body, "開頭 enp", "saved with ⌘S");
  await visible(page.locator(".reader-tree"));
  await page.getByRole("button", { name: "完成" }).click();
  await visible(page.locator(".article-read").getByText("開頭 enp"));

  // 17. [ hides and shows the tree, ] the column beside, p the panel beside
  await onPage(page);
  await page.keyboard.press("[");
  await page.locator(".reader-tree").waitFor({ state: "hidden" });
  await page.keyboard.press("[");
  await visible(page.locator(".reader-tree"));
  const sideToggle = page.locator("button.article-side");
  const shown = await sideToggle.getAttribute("aria-expanded");
  await page.keyboard.press("]");
  await eventually(() => sideToggle.getAttribute("aria-expanded"), shown === "true" ? "false" : "true", "] toggles the column");
  await page.keyboard.press("]");
  await eventually(() => sideToggle.getAttribute("aria-expanded"), shown, "] toggles it back");
  const beside = page.getByRole("button", { name: "在旁邊打開", exact: true });
  await page.keyboard.press("p");
  await eventually(() => beside.getAttribute("aria-pressed"), "true", "p opens the panel beside");
  await onPage(page);
  await page.keyboard.press("p");
  await eventually(() => beside.getAttribute("aria-pressed"), "false", "p closes it");

  // selected words have their menu (畫線, 送到…): the page's keys wait meanwhile
  await selectWords(page.locator(".article-read .article-body"), "開頭");
  await visible(page.getByRole("toolbar", { name: "畫線" }));
  await page.keyboard.press("e");
  await page.waitForTimeout(300);
  equal(await page.locator(".article-body-editing").count(), 0, "e over selected words does not edit");
  await page.evaluate(() => document.getSelection()?.removeAllRanges());
  await gone(page.locator(".hl-menu"));

  // 18. n makes a note in this article's folder, ready to type; on the board list n makes a board
  await onPage(page);
  await page.keyboard.press("n");
  await page.waitForURL((u) => u.pathname.startsWith("/read/") && !u.pathname.endsWith(id));
  await visible(page.locator(".article-body-editing"));
  const made = decodeURIComponent(new URL(page.url()).pathname.slice("/read/".length));
  equal((await json(`/api/articles/${made}`)).folderId, folder, "the new note is in the article's folder");
  await page.goto(`${h.baseUrl}/spaces`);
  await visible(page.getByRole("button", { name: "新增白板" }).first());
  await onPage(page);
  await page.keyboard.press("n");
  await visible(page.getByRole("dialog", { name: "新增白板" }));
  equal(errors, [], "page errors in 文件");
}
