import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, putElements } from "../fixtures";
import type { Locator, Page, Route } from "playwright-core";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** scrolls the article's page well down (a tall block put at its end), and says how far the article's bar is from the paper's top */
async function scrollArticle(page: Page) {
  await page.locator(".reader-main").evaluate((el) => {
    const tall = document.createElement("div"); tall.className = "e2e-tall"; tall.style.height = "3000px"; el.append(tall); el.scrollTop = 1500;
  });
}
const barFromTop = (page: Page) => page.locator(".reader-main > .article-top").evaluate((el) =>
  Math.round(el.getBoundingClientRect().top - el.closest(".reader-main")!.getBoundingClientRect().top));
const barLine = (page: Page) => page.locator(".reader-main > .article-top").evaluate((el) => getComputedStyle(el, "::after").backgroundColor);
const unscrollArticle = (page: Page) => page.locator(".reader-main").evaluate((el) => { el.querySelector(".e2e-tall")?.remove(); el.scrollTop = 0; });

export async function run(h: Harness) {
  const S = await createSpace(h, "認知心理學");
  await putElements(h, S, [card("sticky", "系統一與系統二", { x: 0, y: 0 })]);
  const articles = async () => (await (await h.api("/api/articles")).json()) as { id: string; title: string; folderId?: string }[];

  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(h.baseUrl);
  await owner.getByRole("link", { name: "文件", exact: true }).click();
  await visible(owner.getByRole("heading", { name: "文件" }));
  const tree = owner.getByRole("navigation", { name: "目錄" });
  // with no article open there is no side column: the paper reaches the window's right edge, less the shell's 8px edge
  equal(await owner.locator(".reader-main").evaluate((el) => window.innerWidth - Math.round(el.getBoundingClientRect().right)), 8,
    "the page reaches the right edge with no article open");
  // the tree has no scroll bar: where there is more above or below, it fades out at that edge (none when it does not scroll)
  const treeColumn = owner.locator(".reader-tree");
  const fades = () => treeColumn.evaluate((el) => ["--fade-top", "--fade-bottom"].map((p) => getComputedStyle(el).getPropertyValue(p)));
  equal(await treeColumn.evaluate((el) => getComputedStyle(el).scrollbarWidth), "none", "no bar beside the tree");
  equal(await fades(), ["0", "0"], "a tree that does not scroll does not fade");
  await treeColumn.evaluate((el) => { const tall = document.createElement("div"); tall.className = "e2e-tall"; tall.style.height = "3000px"; el.append(tall); });
  await eventually(fades, ["0", "1"], "at the top, only the bottom fades");
  await treeColumn.evaluate((el) => { el.scrollTop = (el.scrollHeight - el.clientHeight) / 2; });
  await eventually(fades, ["1", "1"], "in the middle, both edges fade");
  await treeColumn.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await eventually(fades, ["1", "0"], "at the end, only the top fades");
  await treeColumn.evaluate((el) => { el.querySelector(".e2e-tall")?.remove(); el.scrollTop = 0; });
  const ribbon = owner.getByRole("navigation", { name: "功能列" });
  const unread = ribbon.locator('[data-area="inbox"] .ribbon-badge');

  // one 新增 menu for a note or a folder (web pages come from the Chrome extension: clipper); a folder is named in place
  const add = async (what: "筆記" | "資料夾") => {
    await tree.getByRole("button", { name: "新增", exact: true }).click();
    await tree.getByRole("menuitem", { name: what }).click();
  };
  await add("資料夾");
  const rename = tree.getByRole("textbox", { name: "資料夾名稱" });
  await rename.fill("讀書筆記");
  await rename.press("Enter");
  await visible(tree.getByText("讀書筆記"));
  await eventually(async () => (await (await h.api("/api/folders")).json()).map((f: any) => f.name), ["讀書筆記"], "folder made");

  // a note in it, written with a mention of the space
  await tree.locator(".tree-row", { hasText: "讀書筆記" }).hover();
  await tree.getByRole("button", { name: "讀書筆記 的選單" }).click();
  await tree.getByRole("menuitem", { name: "新筆記" }).click();
  const title = owner.getByRole("textbox", { name: "標題" });
  await visible(title);
  await title.fill("快思慢想");
  const body = owner.locator(".article-body-editing .ProseMirror");
  await body.click();
  await owner.keyboard.type("## 重點\n讀到 [[認知");
  await visible(owner.locator(".mention-menu-item", { hasText: "認知心理學" }));
  await owner.keyboard.press("Enter");
  await owner.keyboard.type("的第三章");
  // typing only keeps a draft on this device; Ctrl/⌘ S sends it
  await owner.locator(".article-body-editing .ProseMirror").press("ControlOrMeta+s");
  await visible(owner.getByRole("status").getByText("已存到伺服器"));
  const [note] = await articles();
  equal(note?.title, "快思慢想", "the note's title");
  const folders = (await (await h.api("/api/folders")).json()) as { id: string }[];
  equal(note?.folderId, folders[0]!.id, "the note sits in its folder");
  const stored = await (await h.api(`/api/articles/${note!.id}`)).json();
  if (!stored.body.includes(`[[${S}|認知心理學]]`)) throw new Error(`mention not stored: ${stored.body}`);

  // read view: the mention opens the space, the outline lists the heading
  await owner.getByRole("button", { name: "完成" }).click();
  await visible(owner.getByRole("heading", { name: "快思慢想", level: 1 }));
  // above it the folder it is in; under the title what it is, and that nothing mentions it yet
  await visible(owner.locator(".article-top .article-path", { hasText: "讀書筆記" }));
  await visible(owner.locator(".article-meta", { hasText: "筆記" }).getByText("還沒被提到"));
  await visible(owner.getByRole("tab", { name: "提到 1", exact: true }));
  await owner.getByRole("tab", { name: /^提到/ }).click();
  await visible(owner.locator(".reader-side").getByText("認知心理學"));
  await owner.getByRole("tab", { name: "大綱" }).click();
  await visible(owner.locator(".side-outline").getByText("重點"));
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-desktop.png` });
  if (SHOTS) {
    await tree.getByRole("button", { name: "新增", exact: true }).click();
    await owner.screenshot({ path: `${SHOTS}/reader-new-menu.png` });
    await owner.keyboard.press("Escape");
    await owner.getByRole("button", { name: "更多動作" }).click();
    await owner.screenshot({ path: `${SHOTS}/reader-more-menu.png` });
    await owner.keyboard.press("Escape");
    await gone(owner.getByRole("menu"));
  }
  if (SHOTS) {
    const p = await h.newPage({ loggedIn: true, device: "phone" });
    await p.goto(`${h.baseUrl}/read/${note!.id}`);
    await visible(p.getByRole("heading", { name: "快思慢想", level: 1 }));
    await p.screenshot({ path: `${SHOTS}/reader-phone.png` });
    await p.getByRole("button", { name: "更多動作" }).click();
    await p.getByRole("menuitem", { name: "編輯" }).click();
    await visible(p.getByRole("textbox", { name: "標題" }));
    await p.screenshot({ path: `${SHOTS}/reader-phone-edit.png` });
    await p.context().close();
  }

  // a second note that cites the first: the first shows it as a backlink
  await putElements(h, S, [card("sticky", `見 [[${note!.id}|快思慢想]]`, { x: 300, y: 0 })]);
  await owner.reload();
  // 被 1 個地方提到 under the title opens the side panel's 被提到
  await owner.getByRole("tab", { name: "大綱" }).click();
  await owner.getByRole("button", { name: "被 1 個地方提到" }).click();
  await visible(owner.getByRole("tab", { name: "被提到 1", selected: true }));
  await visible(owner.locator(".reader-side").getByText("見 快思慢想"));
  // the side column folds away for more room to read; the article's bar brings it back, and this device remembers
  const sideColumn = owner.locator(".reader-side-wrap");
  const articleWidth = async () => owner.locator(".reader-main").evaluate((el) => el.getBoundingClientRect().width);
  // the article's paper has both top corners round; the side column is a card of its own beside it, round all around
  equal(await owner.locator(".reader-paper").evaluate((el) => getComputedStyle(el).borderRadius), "28px", "the paper is round at every corner");
  equal(await sideColumn.evaluate((el) => [getComputedStyle(el).borderRadius, getComputedStyle(el).borderLeftStyle]),
    ["16px", "none"], "the side column is a card, not a column ruled off the paper");
  equal(await sideColumn.evaluate((el) => window.innerWidth - el.getBoundingClientRect().right), 8, "with the shell's edge at its right");
  equal(await owner.locator(".side-head").evaluate((el) => el.getBoundingClientRect().height), 48, "its head as tall as the white board's");
  // the article's scroll bar is always there, as Gmail's (2026-12-17): a 12px groove of the paper's own against its right
  // edge, the article scrolling inside the paper, so that the paper's round corners (its overflow cut) cut the bar too
  equal(await owner.locator(".reader-paper").evaluate((el) => getComputedStyle(el).overflow), "hidden", "the paper cuts what is in it at its round corners");
  const bars = await h.newPage({ loggedIn: true, scrollBars: true });
  await bars.goto(owner.url());
  const paper = bars.locator(".reader-main");
  await visible(paper.locator(".article-top"));
  await paper.evaluate((el) => { const tall = document.createElement("div"); tall.className = "e2e-tall"; tall.style.height = "3000px"; el.append(tall); });
  const groove = () => paper.evaluate((el: HTMLElement) => [el.offsetWidth - el.clientWidth,
    Math.round(el.parentElement!.getBoundingClientRect().right - el.getBoundingClientRect().right), getComputedStyle(el).scrollbarColor]);
  equal(await groove(), [12, 0, "auto"], "a 12px bar against the paper's right edge while the article is still");
  await paper.evaluate((el) => { el.scrollTop = 200; });
  await eventually(groove, [12, 0, "auto"], "the same while it scrolls");
  await paper.evaluate((el) => { el.scrollTop = 0; });
  if (SHOTS) await bars.screenshot({ path: `${SHOTS}/reader-scrollbar.png` });
  await bars.context().close();
  // the article's bar stays at the paper's top as the article scrolls (2026-12-02), a line under it only while it is stuck there
  equal(await barLine(owner), "rgba(0, 0, 0, 0)", "no line under the bar at the article's top");
  await scrollArticle(owner);
  await eventually(() => barFromTop(owner), 0, "the bar stays at the paper's top");
  await eventually(async () => (await barLine(owner)) !== "rgba(0, 0, 0, 0)", true, "a line under the bar while it is stuck");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-bar-stuck.png` });
  await unscrollArticle(owner);
  const before = await articleWidth();
  await owner.getByRole("button", { name: "收合側欄" }).click();
  await sideColumn.waitFor({ state: "hidden" });
  equal((await articleWidth()) > before + 200, true, "the article takes the column's room");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-side-folded.png` });
  await owner.reload();
  await visible(owner.getByRole("heading", { name: "快思慢想", level: 1 }));
  await sideColumn.waitFor({ state: "hidden" });
  const sideToggle = owner.locator(".article-top").getByRole("button", { name: "被提到、畫線與大綱" });
  equal(await sideToggle.getAttribute("aria-expanded"), "false", "the toggle says the column is folded");
  await sideToggle.click();
  await visible(owner.locator(".reader-side").getByText("見 快思慢想"));
  equal(await sideToggle.getAttribute("aria-expanded"), "true", "the toggle says the column is shown");
  // the tree hides from its own top, and 目錄 at the left of the article's bar brings it back
  await owner.getByRole("button", { name: "收合目錄" }).click();
  await owner.locator(".reader-tree").waitFor({ state: "hidden" });
  await owner.locator(".article-top").getByRole("button", { name: "目錄", exact: true }).click();
  await visible(owner.getByRole("navigation", { name: "目錄" }));
  equal(await owner.locator(".article-top").getByRole("button", { name: "目錄", exact: true }).count(), 0, "no 目錄 while the tree is beside");
  // the tree's edge is dragged to make it wider; this device keeps the width, for the inbox's column too; a double
  // click puts it back
  const treeWidth = async () => Math.round(await owner.locator(".reader-tree").evaluate((el) => el.getBoundingClientRect().width));
  equal(await treeWidth(), 240, "the tree starts 240px wide");
  const edge = owner.getByRole("separator", { name: "調整目錄寬度" });
  const dragEdge = async (by: number) => {
    const box = (await edge.boundingBox())!;
    await owner.mouse.move(box.x + box.width / 2, box.y + 400);
    await owner.mouse.down();
    await owner.mouse.move(box.x + box.width / 2 + by, box.y + 400, { steps: 5 });
    await owner.mouse.up();
  };
  await dragEdge(120);
  equal(await treeWidth(), 360, "dragged 120px wider");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-tree-wide.png` });
  await dragEdge(-400);
  equal(await treeWidth(), 180, "never narrower than 180px");
  await dragEdge(160);
  equal(await treeWidth(), 340, "wider again");
  await owner.reload();
  await visible(owner.getByRole("heading", { name: "快思慢想", level: 1 }));
  equal(await treeWidth(), 340, "kept through a reload");
  await owner.goto(`${h.baseUrl}/inbox`);
  const feedsColumn = owner.getByRole("navigation", { name: "訂閱" });
  await visible(feedsColumn);
  equal(Math.round(await feedsColumn.evaluate((el) => el.getBoundingClientRect().width)), 340, "the inbox's column is as wide");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/inbox-side-wide.png` });
  await owner.goto(`${h.baseUrl}/read/${note!.id}`);
  await visible(owner.getByRole("heading", { name: "快思慢想", level: 1 }));
  await edge.dblclick();
  equal(await treeWidth(), 240, "a double click puts it back");
  // 被提到、大綱 is dragged at its left edge the same way, kept on this device
  const sideWidth = async () => Math.round(await sideColumn.evaluate((el) => el.getBoundingClientRect().width));
  const sideStart = await sideWidth();
  const sideEdge = owner.getByRole("separator", { name: "調整被提到與大綱的寬度" });
  const sideBox = (await sideEdge.boundingBox())!;
  await owner.mouse.move(sideBox.x + sideBox.width / 2, sideBox.y + 400);
  await owner.mouse.down();
  await owner.mouse.move(sideBox.x + sideBox.width / 2 - 60, sideBox.y + 400, { steps: 5 });
  await owner.mouse.up();
  equal(await sideWidth(), sideStart + 60, "dragged 60px wider");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-side-wide.png` });
  await owner.reload();
  await visible(owner.getByRole("heading", { name: "快思慢想", level: 1 }));
  equal(await sideWidth(), sideStart + 60, "kept through a reload");
  await sideEdge.dblclick();
  equal(await sideWidth(), sideStart, "a double click puts it back");
  // folded, 被 1 個地方提到 under the title opens it too
  await owner.getByRole("button", { name: "收合側欄" }).click();
  await owner.getByRole("button", { name: "被 1 個地方提到" }).click();
  await visible(owner.locator(".reader-side").getByText("見 快思慢想"));
  await owner.reload();
  await visible(owner.locator(".reader-side").getByText("見 快思慢想"));
  // on a phone the side column opens as a drawer
  const narrow = await h.newPage({ loggedIn: true, device: "phone" });
  await narrow.goto(`${h.baseUrl}/read/${note!.id}`);
  await narrow.getByRole("button", { name: "被 1 個地方提到" }).click();
  await visible(narrow.locator(".reader.drawer-side .reader-side").getByText("見 快思慢想"));
  if (SHOTS) await narrow.screenshot({ path: `${SHOTS}/reader-phone-backlinks.png` });
  // its fold button closes the drawer
  await narrow.getByRole("button", { name: "收合側欄" }).click();
  await gone(narrow.locator(".reader-backdrop"));
  await narrow.getByRole("button", { name: "被提到、畫線與大綱" }).click();
  // the drawer covers most of the backdrop: tap the strip beside it
  await narrow.locator(".reader-backdrop").click({ position: { x: 10, y: 300 } });
  await gone(narrow.locator(".reader-backdrop"));
  // one bar above the title: 目錄, where it is, ⋯ (編輯 under it), then 被提到、畫線與大綱 (AI is 問 AI's ✨); the text's size is on 設定
  const bar = narrow.locator(".article-top");
  equal(await bar.getByRole("button").evaluateAll((bs) => (bs as HTMLElement[]).filter((b) => b.offsetParent).map((b) => b.getAttribute("aria-label") ?? b.textContent)),
    ["目錄", "更多動作", "被提到、畫線與大綱"], "the article's bar on a phone");
  equal(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth), true, "the bar fits a phone's width");
  await scrollArticle(narrow);
  await eventually(() => barFromTop(narrow), 0, "on a phone too the bar stays at the top as the article scrolls");
  if (SHOTS) await narrow.screenshot({ path: `${SHOTS}/reader-bar-stuck-phone.png` });
  await unscrollArticle(narrow);
  equal(await narrow.locator(".reader-mobile-bar").count(), 0, "no second bar");
  await bar.getByRole("button", { name: "更多動作" }).click();
  await narrow.getByRole("menuitem", { name: "編輯" }).click();
  await visible(narrow.getByRole("textbox", { name: "標題" }));
  await narrow.context().close();
  // the link to it, copied from ⋯
  await owner.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: h.baseUrl });
  await owner.getByRole("button", { name: "更多動作" }).click();
  await owner.getByRole("menuitem", { name: "複製連結" }).click();
  await visible(owner.locator(".reader-notice.ok").getByText("已複製連結"));
  equal(await owner.evaluate("navigator.clipboard.readText()"), `${h.baseUrl}/read/${note!.id}`, "the copied link");

  // dragging the note to 未分類 takes it out of the folder
  await tree.locator(".tree-row", { hasText: "快思慢想" }).dragTo(tree.locator(".tree-unfiled"));
  await eventually(async () => (await articles())[0]?.folderId ?? null, null, "moved to 未分類");
  await visible(owner.locator(".article-top .article-path", { hasText: "未分類" }));
  // and back, from ⋯ 移到資料夾…
  await owner.getByRole("button", { name: "更多動作" }).click();
  await owner.getByRole("menuitem", { name: "移到資料夾…" }).click();
  const mover = owner.getByRole("dialog", { name: "移到資料夾" });
  // a search box over every folder: typing narrows it, Enter moves into the one chosen
  await mover.getByRole("combobox", { name: "移到" }).fill("讀書");
  equal(await mover.getByRole("option").evaluateAll((os) => os.map((o) => o.getAttribute("aria-label"))), ["讀書筆記"], "found by its name");
  await mover.getByRole("combobox", { name: "移到" }).press("Enter");
  await gone(mover);
  await eventually(async () => (await articles())[0]?.folderId ?? null, folders[0]!.id, "moved back into its folder");
  await visible(owner.locator(".article-top .article-path", { hasText: "讀書筆記" }));

  // without dragging (a phone, or a mouse that would rather not): ⋯ 移到資料夾… on a row of the tree
  const made = async (name: string, parentId?: string) =>
    (await (await h.api("/api/folders", { method: "POST", body: JSON.stringify({ name, ...(parentId ? { parentId } : {}) }) })).json()) as { id: string };
  const psych = await made("心理學");
  await made("系統", folders[0]!.id);
  await owner.reload();
  await visible(owner.getByRole("heading", { name: "快思慢想", level: 1 }));
  const rowMove = async (page: Page, name: string) => {
    const row = page.getByRole("navigation", { name: "目錄" }).locator(".tree-row", { hasText: name }).first();
    await row.hover();
    await row.getByRole("button", { name: `${name} 的選單` }).click();
    await page.getByRole("menuitem", { name: "移到資料夾…" }).click();
    return page.getByRole("dialog", { name: "移到資料夾" });
  };
  const moveTo = async (dialog: Locator, label: string) => {
    await dialog.getByRole("option", { name: label, exact: true }).first().click();
    await gone(dialog);
  };
  const labels = (dialog: Locator) => dialog.getByRole("option").evaluateAll((os) => os.map((o) => o.getAttribute("aria-label")));
  const folderItem = (name: string) => tree.getByRole("treeitem").filter({ has: owner.locator(":scope > .tree-folder", { hasText: name }) });
  // an article into another folder, kept after reloading
  await moveTo(await rowMove(owner, "快思慢想"), "心理學");
  await eventually(async () => (await articles()).find((a) => a.id === note!.id)?.folderId ?? null, psych.id, "the article moved from the tree");
  await owner.reload();
  await visible(folderItem("心理學").locator(".tree-row", { hasText: "快思慢想" }));
  // and out of every folder
  await moveTo(await rowMove(owner, "快思慢想"), "未分類");
  await eventually(async () => (await articles()).find((a) => a.id === note!.id)?.folderId ?? null, null, "the article moved to 未分類 from the tree");
  await moveTo(await rowMove(owner, "快思慢想"), "讀書筆記");
  await eventually(async () => (await articles()).find((a) => a.id === note!.id)?.folderId ?? null, folders[0]!.id, "the article back in its folder");
  // a folder: never into itself or what is below it; its articles go with it
  const folderMover = await rowMove(owner, "讀書筆記");
  equal(await labels(folderMover.getByRole("group", { name: "所有資料夾" })), ["最上層（目前位置）", "心理學"], "where a folder can go");
  // the folders moved into last, on top; a search finds a folder by its path
  equal(await labels(folderMover.getByRole("group", { name: "最近移過去的" })), ["心理學"], "the folder moved into last");
  await folderMover.getByRole("combobox", { name: "移到" }).fill("沒有這個");
  await visible(folderMover.getByText("找不到符合「沒有這個」的資料夾"));
  await folderMover.getByRole("combobox", { name: "移到" }).press("Escape");
  equal(await folderMover.getByRole("combobox", { name: "移到" }).inputValue(), "", "Escape clears the search first");
  await visible(folderMover);
  await moveTo(folderMover, "心理學");
  const parentOf = async (id: string) => ((await (await h.api("/api/folders")).json()) as { id: string; parentId?: string }[]).find((f) => f.id === id)?.parentId ?? null;
  await eventually(() => parentOf(folders[0]!.id), psych.id, "the folder moved from the tree");
  await visible(folderItem("心理學").locator(".tree-row", { hasText: "快思慢想" }));
  equal((await articles()).find((a) => a.id === note!.id)?.folderId, folders[0]!.id, "its article still in it");
  await moveTo(await rowMove(owner, "讀書筆記"), "最上層");
  await eventually(() => parentOf(folders[0]!.id), null, "the folder back at the top");
  // on a phone, in the tree's drawer, where nothing can be dragged
  const handset = await h.newPage({ loggedIn: true, device: "phone" });
  await handset.goto(`${h.baseUrl}/read/${note!.id}`);
  await handset.getByRole("button", { name: "目錄" }).click();
  await moveTo(await rowMove(handset, "快思慢想"), "心理學");
  await eventually(async () => (await articles()).find((a) => a.id === note!.id)?.folderId ?? null, psych.id, "moved on a phone");
  await handset.context().close();
  await h.api(`/api/articles/${note!.id}`, { method: "PATCH", body: JSON.stringify({ folderId: folders[0]!.id }) });
  await owner.reload();
  await visible(owner.getByRole("heading", { name: "快思慢想", level: 1 }));

  // a note brought over from elsewhere gets where it came from, from ⋯ 來源網址…: its icon in the tree becomes a page's
  const noteIcon = tree.locator(".tree-row", { hasText: "快思慢想" }).locator(".tree-icon");
  equal(await noteIcon.getAttribute("data-kind"), "note", "a note's icon");
  const openSource = async () => {
    await owner.getByRole("button", { name: "更多動作" }).click();
    await owner.getByRole("menuitem", { name: "來源網址…" }).click();
    return owner.getByRole("dialog", { name: "來源網址" });
  };
  let source = await openSource();
  await source.getByRole("textbox", { name: "網址" }).fill("https://example.com/thinking-fast#ch3");
  await source.getByRole("button", { name: "儲存" }).click();
  await gone(source);
  await eventually(async () => (await (await h.api(`/api/articles/${note!.id}`)).json()).sourceUrl, "https://example.com/thinking-fast", "source saved");
  await eventually(() => noteIcon.getAttribute("data-kind"), "web", "a page's icon");
  await visible(owner.locator(".article-meta", { hasText: "網頁文章" }).getByRole("link", { name: "example.com" }));
  await owner.reload();
  await visible(owner.getByRole("heading", { name: "快思慢想", level: 1 }));
  await eventually(() => noteIcon.getAttribute("data-kind"), "web", "still a page's icon after reloading");

  // an address another article has is refused, and this one keeps its own
  const taken = await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "原本的那篇", body: "x", sourceUrl: "https://example.com/taken" }) })).json();
  source = await openSource();
  equal(await source.getByRole("textbox", { name: "網址" }).inputValue(), "https://example.com/thinking-fast", "the address it has");
  await source.getByRole("textbox", { name: "網址" }).fill("https://example.com/taken");
  await source.getByRole("button", { name: "儲存" }).click();
  await visible(source.getByRole("alert").getByText("已經有文章用這個網址：「原本的那篇」"));
  equal((await (await h.api(`/api/articles/${note!.id}`)).json()).sourceUrl, "https://example.com/thinking-fast", "its own address kept");

  // cleared, it is a note again
  await source.getByRole("textbox", { name: "網址" }).fill("");
  await source.getByRole("button", { name: "儲存" }).click();
  await gone(source);
  await eventually(() => noteIcon.getAttribute("data-kind"), "note", "a note's icon again");
  await visible(owner.locator(".article-meta", { hasText: "筆記" }));
  equal((await (await h.api(`/api/articles/${note!.id}`)).json()).sourceUrl, undefined, "no source");
  await h.api(`/api/articles/${taken.id}`, { method: "DELETE" });

  // the mention on the canvas card leads back here, also when clicked before the page knows what it is
  const slowLookup = async (route: Route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue().catch(() => {}); };
  await owner.route("**/api/elements/lookup*", slowLookup);
  await owner.goto(`${h.baseUrl}/s/${S}`);
  await owner.locator(".card a.mention", { hasText: "快思慢想" }).click();
  await visible(owner.getByRole("heading", { name: "快思慢想", level: 1 }));
  await owner.unroute("**/api/elements/lookup*", slowLookup);

  // search finds the note
  await owner.goto(`${h.baseUrl}/search?q=${encodeURIComponent("第三章")}`);
  await visible(owner.locator(".hit", { hasText: "快思慢想" }).getByText("文章"));

  // deleting it (asking first, from ⋯, is in trash): a fresh tree no longer lists it
  await h.api(`/api/articles/${note!.id}`, { method: "DELETE" });
  await eventually(async () => (await articles()).length, 0, "deleted");
  await owner.goto(`${h.baseUrl}/read`);
  await visible(tree.getByText("讀書筆記"));
  await gone(tree.getByText("快思慢想"));

  // a new note goes into 未分類
  await add("筆記");
  await visible(owner.getByRole("textbox", { name: "標題" }));
  {
    const [loose] = await articles();
    equal(loose?.folderId ?? null, null, "the new note in 未分類");
    await owner.getByRole("button", { name: "完成" }).click();
    await h.api(`/api/articles/${loose!.id}`, { method: "DELETE" });
    await eventually(async () => (await articles()).some((a) => a.id === loose!.id), false, "the new note deleted");
    await owner.goto(`${h.baseUrl}/read`);
    await visible(tree.getByText("讀書筆記"));
  }

  // a web page saved by its address: its text becomes an article in the chosen folder, and a second save opens it
  const paragraphs = Array.from({ length: 6 }, (_, i) => `<p>第 ${i + 1} 段：系統一很快，系統二很慢，這段文字夠長，會被當成正文。</p>`).join("");
  const site = createServer((req, res) => {
    if (req.url === "/rss") {
      const at = (path: string) => `http://127.0.0.1:${(site.address() as AddressInfo).port}${path}`;
      res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
      return res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>雙系統部落格</title><link>${at("/")}</link>
        <item><title>從訂閱來的雙系統</title><link>${at("/post?from=rss")}</link><guid>1</guid><description>系統一與系統二的摘要</description></item>
        <item><title>不想讀的這篇</title><link>${at("/skip")}</link><guid>2</guid></item>
      </channel></rss>`);
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<html><head><title>雙系統理論</title></head><body><nav>選單</nav><article><h1>雙系統理論</h1>${paragraphs}
      <p><a href="/more">延伸閱讀</a></p></article></body></html>`);
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  const pageUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/post`;
  try {
    // saved by its address (think article save; the web page has no such button any more, see clipper)
    const imported = await h.api("/api/articles/import", { method: "POST", body: JSON.stringify({ url: pageUrl, folderId: folders[0]!.id }) });
    equal(imported.status, 201, "saved by its address");
    await owner.goto(`${h.baseUrl}/read/${((await imported.json()) as { article: { id: string } }).article.id}`);
    await visible(owner.getByRole("heading", { name: "雙系統理論", level: 1 }));
    await visible(owner.locator(".article-read").getByText("第 3 段", { exact: false }));
    await visible(tree.getByText("雙系統理論"));
    const [saved] = await articles();
    equal(saved?.folderId, folders[0]!.id, "the page sits in the chosen folder");
    const stored = await (await h.api(`/api/articles/${saved!.id}`)).json();
    equal(stored.sourceUrl, pageUrl, "the page keeps its address");
    // a web article says where it came from, and its site's name leads to the original
    const site = owner.locator(".article-meta", { hasText: "網頁文章" }).getByRole("link", { name: "127.0.0.1" });
    equal(await site.getAttribute("href"), pageUrl, "the link to the original");
    if (!stored.body.includes(`(${pageUrl.replace("/post", "/more")})`)) throw new Error(`link not made absolute: ${stored.body}`);
    if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-imported.png` });

    const again = await h.api("/api/articles/import", { method: "POST", body: JSON.stringify({ url: `${pageUrl}#top` }) });
    equal(again.status, 200, "the address saved before");
    equal((await articles()).length, 1, "saved once");

    // a subscription: its entries wait in the inbox, one is saved as an article, the other skipped
    // the inbox is an area of its own, reached from the ribbon
    await ribbon.getByRole("link", { name: /^收件匣/ }).click();
    await owner.waitForURL(`${h.baseUrl}/inbox`);
    await visible(owner.getByRole("heading", { name: "收件匣", level: 1 }));
    // what happens to what waits is behind the ⓘ beside the heading: a tap opens it, Escape closes it
    const note = owner.getByRole("tooltip");
    equal(await note.isVisible(), false, "the note is not on the page until asked for");
    await owner.getByRole("button", { name: "收件匣的說明" }).click();
    await visible(note.getByText("30 天後自動移除，翻譯過的也一樣", { exact: false }));
    await owner.keyboard.press("Escape");
    await note.waitFor({ state: "hidden" });
    await owner.getByRole("button", { name: "管理訂閱" }).click();
    const feeds = owner.getByRole("dialog", { name: "管理訂閱" });
    await feeds.getByRole("textbox", { name: "網址" }).fill(pageUrl.replace("/post", "/rss"));
    await feeds.getByRole("button", { name: "訂閱", exact: true }).click();
    await visible(feeds.getByRole("status").getByText("已訂閱「雙系統部落格」"));
    await visible(feeds.getByRole("navigation", { name: "訂閱清單" }).getByLabel("2 篇未讀"));
    await feeds.getByRole("button", { name: "關閉" }).click();
    // 全部 is one list of every entry, newest first (no section per subscription), with how many wait
    await visible(owner.locator(".inbox-head-count", { hasText: "2 篇" }));
    await eventually(async () => [await owner.locator(".inbox-list").count(), await owner.locator(".inbox-list > .inbox-item").count()], [1, 2], "one list of both entries in 全部");
    const entry = owner.locator(".inbox-item", { hasText: "從訂閱來的雙系統" });
    await visible(entry.getByText("系統一與系統二的摘要"));
    // its title reads it here; ↗ beside it is the original, in a new tab; then 閱讀, 放到文件 and 略過
    const original = entry.getByRole("link", { name: "在新分頁打開原文：從訂閱來的雙系統" });
    equal(await original.getAttribute("href"), pageUrl.replace("/post", "/post?from=rss"), "the entry's link");
    equal(await original.getAttribute("target"), "_blank", "opens in a new tab");
    equal((await original.getAttribute("rel"))?.includes("noopener"), true, "without a hold on this page");
    await visible(entry.locator(".inbox-meta", { hasText: "雙系統部落格 · " }));
    equal(await entry.locator("button:not(.info-tip)").allTextContents(), ["閱讀", "翻譯", "放到文件 ▾", "略過"], "the entry's buttons");
    equal(await entry.getByRole("link").count(), 2, "the title and ↗");
    await visible(entry.getByRole("button", { name: /^還剩 \d+ 天$/ }));
    await visible(unread.getByText("2", { exact: true }));
    if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-inbox.png` });
    {
      // on a phone the two buttons go under the entry
      const p = await h.newPage({ loggedIn: true, device: "phone" });
      // where the inbox used to be
      await p.goto(`${h.baseUrl}/read/inbox`);
      await p.waitForURL(`${h.baseUrl}/inbox`);
      const item = p.locator(".inbox-item", { hasText: "從訂閱來的雙系統" });
      await visible(item);
      const summary = (await item.locator(".inbox-summary").boundingBox())!;
      const save = (await item.getByRole("button", { name: "閱讀" }).boundingBox())!;
      if (!(save.y >= summary.y + summary.height)) throw new Error(`buttons not under the entry: ${JSON.stringify({ summary, save })}`);
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/reader-inbox-phone.png` });
      equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "inbox on a phone is no wider");
      // the subscriptions are a drawer from the left, opened by the button beside the heading, as the reading area's
      // tree is (2026-12-15): no row of them over the entries, no 管理訂閱 on the page
      const drawer = p.getByRole("navigation", { name: "訂閱" });
      equal(await drawer.isVisible(), false, "the drawer starts closed");
      await visible(p.getByRole("heading", { name: "全部", level: 1 }));
      equal(await p.locator(".inbox-head").getByRole("button", { name: "管理訂閱" }).isVisible(), false, "管理訂閱 is in the drawer");
      const opener = p.getByRole("button", { name: "訂閱清單", exact: true });
      await opener.click();
      await visible(drawer.getByRole("link", { name: /^全部/ }));
      equal(await opener.getAttribute("aria-expanded"), "true", "the button says the drawer is open");
      const box = (await drawer.boundingBox())!;
      equal(box.x === 0 && box.width <= 300, true, `a drawer at the left (${JSON.stringify(box)})`);
      await visible(drawer.getByRole("button", { name: "管理訂閱" }));
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/inbox-side-phone.png` });
      // closed by its own button, and by a press beside it
      await drawer.getByRole("button", { name: "收起訂閱清單" }).click();
      await drawer.waitFor({ state: "hidden" });
      await opener.click();
      await visible(drawer);
      await p.mouse.click(360, 400);
      await drawer.waitFor({ state: "hidden" });
      // a subscription picked: the drawer closes, the heading says which
      await opener.click();
      await drawer.getByRole("link", { name: /^雙系統部落格/ }).click();
      await p.waitForURL(/\/inbox\/[^/?]+$/);
      await drawer.waitFor({ state: "hidden" });
      await visible(p.getByRole("heading", { name: "雙系統部落格", level: 1 }));
      await visible(p.getByRole("button", { name: "全部略過 雙系統部落格" }));
      await p.context().close();
    }
    // beside the ribbon the subscriptions are the side column: one shows its entries alone, 全部略過 at the top
    const subscriptions = owner.getByRole("navigation", { name: "訂閱" });
    {
      // subscriptions in groups: made in 管理訂閱, each title folds its group away, a subscription is dragged to another
      await owner.getByRole("button", { name: "管理訂閱" }).click();
      const manage = owner.getByRole("dialog", { name: "管理訂閱" });
      owner.once("dialog", (d) => void d.accept("心理學"));
      await manage.getByRole("button", { name: "新增分組" }).click();
      await visible(manage.locator(".feeds-group-name", { hasText: "心理學" }));
      await manage.getByRole("navigation", { name: "訂閱清單" }).getByRole("button", { name: /雙系統部落格/ }).click();
      const groupOf = manage.getByRole("form", { name: "訂閱 雙系統部落格" }).getByRole("radiogroup", { name: "分組" });
      await groupOf.getByRole("radio", { name: "心理學" }).click();
      await eventually(() => groupOf.getByRole("radio", { name: "心理學" }).getAttribute("aria-checked"), "true", "put in 心理學");
      if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-inbox-groups-dialog.png` });
      await manage.getByRole("button", { name: "關閉" }).click();
      const group = subscriptions.getByRole("group", { name: "心理學" });
      const title = group.getByRole("button", { name: /^心理學/ });
      await visible(group.getByRole("link", { name: /^雙系統部落格/ }));
      await visible(title.getByText("2", { exact: true }));
      await visible(subscriptions.getByRole("group", { name: "未分組" }));
      if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-inbox-groups.png` });
      {
        // a phone's drawer: the groups are cards with their titles, and fold the same way
        const p = await h.newPage({ loggedIn: true, device: "phone" });
        await p.goto(`${h.baseUrl}/inbox`);
        await p.getByRole("button", { name: "訂閱清單", exact: true }).click();
        const drawer = p.getByRole("navigation", { name: "訂閱" });
        const phoneGroup = drawer.getByRole("group", { name: "心理學" });
        await visible(phoneGroup.getByRole("link", { name: /^雙系統部落格/ }));
        await visible(drawer.getByRole("button", { name: /^未分組/ }));
        if (SHOTS) await p.screenshot({ path: `${SHOTS}/inbox-side-phone-groups.png` });
        await phoneGroup.getByRole("button", { name: /^心理學/ }).click();
        await gone(phoneGroup.getByRole("link", { name: /^雙系統部落格/ }));
        await phoneGroup.getByRole("button", { name: /^心理學/ }).click();
        await p.context().close();
      }
      await title.click();
      await gone(group.getByRole("link", { name: /^雙系統部落格/ }));
      equal(await title.getAttribute("aria-expanded"), "false", "the group is folded");
      await owner.reload();
      await visible(subscriptions.getByRole("group", { name: "心理學" }));
      equal(await subscriptions.getByRole("button", { name: /^心理學/ }).getAttribute("aria-expanded"), "false", "still folded after a reload");
      await subscriptions.getByRole("button", { name: /^心理學/ }).click();
      await subscriptions.getByRole("link", { name: /^雙系統部落格/ }).dragTo(subscriptions.getByRole("group", { name: "未分組" }));
      await visible(subscriptions.getByRole("group", { name: "未分組" }).getByRole("link", { name: /^雙系統部落格/ }));
      const [listed] = await (await h.api("/api/feeds")).json();
      equal(listed.groupId, undefined, "dragged out of its group");
    }
    await subscriptions.getByRole("link", { name: /^雙系統部落格/ }).click();
    await owner.waitForURL(/\/inbox\/[^/?]+$/);
    await visible(owner.getByRole("heading", { level: 1, name: "雙系統部落格" }));
    await visible(owner.getByRole("button", { name: "全部略過 雙系統部落格" }));
    await eventually(async () => [await owner.locator(".inbox-list").count(), await owner.locator(".inbox-list > .inbox-item").count()], [1, 2], "one list of the subscription's entries");
    if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-inbox-feed.png` });
    await owner.locator(".inbox-item", { hasText: "不想讀的這篇" }).getByRole("button", { name: "略過" }).click();
    await gone(owner.locator(".inbox-item", { hasText: "不想讀的這篇" }));
    // a skip is not for good: 全部 lists it as skipped, and it goes back to the inbox from there
    const views = owner.getByRole("navigation", { name: "收件匣檢視" });
    await views.getByRole("link", { name: "全部", exact: true }).click();
    await owner.waitForURL(/\/inbox\/[^/?]+\?show=all$/);
    const skippedOne = owner.locator(".inbox-item", { hasText: "不想讀的這篇" });
    await visible(skippedOne.locator(".inbox-meta", { hasText: "略過於" }));
    await visible(skippedOne.getByText("已略過", { exact: true }));
    if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-inbox-skipped.png` });
    await skippedOne.getByRole("button", { name: "移回收件匣" }).click();
    // still listed, waiting again
    await visible(skippedOne.getByRole("button", { name: "還剩 30 天" }));
    equal(await skippedOne.getByRole("button", { name: "移回收件匣" }).count(), 0, "not skipped any more");
    await views.getByRole("link", { name: "待處理" }).click();
    await owner.waitForURL(/\/inbox\/[^/?]+$/);
    await owner.locator(".inbox-item", { hasText: "不想讀的這篇" }).getByRole("button", { name: "略過" }).click();
    await gone(owner.locator(".inbox-item", { hasText: "不想讀的這篇" }));
    // 閱讀 fetches the full text once and stays in the list, saying so; 閱讀 again reads it (in inbox-articles)
    await entry.getByRole("button", { name: "閱讀" }).click();
    await visible(owner.locator(".inbox-item", { hasText: "從訂閱來的雙系統" }).getByRole("button", { name: "已抓全文" }));
    await entry.getByRole("button", { name: "閱讀" }).click();
    await owner.waitForURL(/\/inbox\/read\/[^/?]+$/);
    const heldId = decodeURIComponent(owner.url().split("/").pop()!);
    await owner.getByRole("link", { name: "回到收件匣" }).click();
    // 放到文件 from the list's card picks where: 未分類 first
    await owner.locator(".inbox-item", { hasText: "從訂閱來的雙系統" }).getByRole("button", { name: "放到文件" }).click();
    equal(await owner.getByRole("menuitem").first().textContent(), "未分類", "未分類 heads the menu");
    await owner.getByRole("menuitem", { name: "未分類" }).click();
    await visible(owner.getByRole("status").getByText("已放到文件「未分類」", { exact: false }));
    await gone(owner.locator(".inbox-item"));
    // back from the article it is still the subscription's list; the whole inbox is empty too
    await visible(owner.getByText("這個訂閱沒有等著處理的文章。", { exact: true }));
    await owner.getByRole("navigation", { name: "訂閱" }).getByRole("link", { name: "全部", exact: true }).click();
    await visible(owner.getByText("收件匣是空的", { exact: false }));
    await gone(unread);
    // the article kept from the card is the one read in the inbox (the same id), in 未分類
    const fromFeed = (await articles()).find((a) => a.title === "雙系統理論" && a.id !== saved!.id);
    equal(fromFeed?.id, heldId, "the article read in the inbox is the one kept");
    equal(fromFeed?.folderId ?? null, null, "kept in 未分類");
    await owner.goto(`${h.baseUrl}/read/${heldId}`);
    await visible(owner.getByRole("heading", { name: "雙系統理論", level: 1 }));
  } finally {
    site.close();
  }

  // beside the ribbon the tree is the side column: the ribbon's 文件 (the area open) hides it and brings it back;
  // narrower it is a drawer the same press opens
  {
    const readItem = ribbon.locator('[data-area="read"]');
    const at = owner.url();
    await readItem.click();
    await tree.waitFor({ state: "hidden", timeout: 5000 });
    equal(owner.url(), at, "the article stays open");
    await readItem.click();
    await visible(tree);
    await owner.setViewportSize({ width: 900, height: 800 });
    await tree.waitFor({ state: "hidden", timeout: 5000 });
    await readItem.click();
    await visible(tree);
    await readItem.click();
    await tree.waitFor({ state: "hidden", timeout: 5000 });
    // a window widening with the drawer open puts the tree back in its column, without the drawer's backdrop
    await readItem.click();
    await visible(tree);
    await owner.setViewportSize({ width: 1050, height: 800 });
    await owner.locator(".reader-backdrop").waitFor({ state: "detached", timeout: 5000 });
    await visible(tree);
    await owner.setViewportSize({ width: 1440, height: 900 });
    await visible(tree);
  }

  await folderColors(h, owner);
  await articleOrder(h, owner);
  await folderOrder(h, owner);
  await dropOnCard(h, owner);
  await lastRead(h);
  await headingFont(h);
}

/** dropped anywhere on a top folder's white card, an article goes into that folder; onto a subfolder, into the subfolder (Paul, 2026-11-20) */
async function dropOnCard(h: Harness, owner: Page) {
  const post = async (path: string, body: object) => (await (await h.api(path, { method: "POST", body: JSON.stringify(body) })).json()).id as string;
  const from = await post("/api/folders", { name: "拖放來源" });
  const to = await post("/api/folders", { name: "拖放目的地" });
  const sub = await post("/api/folders", { name: "拖放子資料夾", parentId: to });
  const moving = await post("/api/articles", { title: "要搬的文章", body: "x", folderId: from });
  await post("/api/articles", { title: "已在目的地", body: "x", folderId: to });
  const folderOf = async () => ((await (await h.api(`/api/articles/${moving}`)).json()).folderId ?? null) as string | null;

  await owner.goto(`${h.baseUrl}/read`);
  const tree = owner.getByRole("navigation", { name: "目錄" });
  const rowOf = (name: string) => owner.locator(".tree-row.tree-folder", { has: owner.locator(".tree-name", { hasText: new RegExp(`^${name}$`) }) });
  const cardOf = (name: string) => tree.locator("li.tree-top").filter({ has: rowOf(name) });
  const rowIn = (name: string) => tree.locator(".tree-row.tree-folder", { has: owner.locator(".tree-name", { hasText: new RegExp(`^${name}$`) }) });
  const expand = async (name: string) => {
    const item = tree.getByRole("treeitem").filter({ has: rowOf(name) }).last();
    await visible(item);
    if ((await item.getAttribute("aria-expanded")) !== "true") await rowIn(name).click();
  };
  await expand("拖放來源");
  await expand("拖放目的地");
  const article = tree.locator(".tree-row.tree-article", { hasText: "要搬的文章" });

  // 1. onto another article in the card: the card's folder, not just its top row
  await article.dragTo(tree.locator(".tree-row.tree-article", { hasText: "已在目的地" }));
  await eventually(folderOf, to, "dropped on an article in the card");
  // 2. onto the card's white edge below its last row
  await expand("拖放來源");
  await article.dragTo(cardOf("拖放來源"), { targetPosition: { x: 40, y: (await cardOf("拖放來源").boundingBox())!.height - 1 } });
  await eventually(folderOf, from, "dropped on the card's bottom edge");
  // 3. onto a subfolder's row: into the subfolder
  await article.dragTo(rowIn("拖放子資料夾"));
  await eventually(folderOf, sub, "dropped on a subfolder");
  // 4. onto 未分類's card: out of every folder
  await expand("拖放子資料夾");
  await article.dragTo(cardOf("未分類"), { targetPosition: { x: 40, y: (await cardOf("未分類").boundingBox())!.height - 1 } });
  await eventually(folderOf, null, "dropped on 未分類's card");
}

/** /read opens the article last read on this device, or the tree's first one, never the empty page (Paul, 2026-11-19) */
async function lastRead(h: Harness) {
  const made = async (title: string) =>
    (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title, body: "x" }) })).json()).id as string;
  const older = await made("先前讀的");
  await new Promise((r) => setTimeout(r, 20));
  const newer = await made("最新的筆記");
  const page = await h.newPage({ loggedIn: true });
  const reading = async (id: string, title: string, why: string) => {
    await page.waitForURL(`${h.baseUrl}/read/${id}`);
    await visible(page.getByRole("heading", { name: title, level: 1 }));
    equal(await page.locator(".reader-empty").count(), 0, why);
  };

  // 1. nothing read yet on this device: the tree's first (未分類 on top, newest made first)
  await page.goto(`${h.baseUrl}/read`);
  await reading(newer, "最新的筆記", "the first article, not the empty page");
  // 2. one read: /read (and the ribbon's 文件) opens it again
  await page.goto(`${h.baseUrl}/read/${older}`);
  await visible(page.getByRole("heading", { name: "先前讀的", level: 1 }));
  await page.goto(`${h.baseUrl}/read`);
  await reading(older, "先前讀的", "the one last read");
  await page.goto(h.baseUrl);
  await page.getByRole("navigation", { name: "功能列" }).getByRole("link", { name: "文件", exact: true }).click();
  await reading(older, "先前讀的", "the ribbon's 文件 opens it too");
  // 3. the one last read deleted: the first again
  equal((await h.api(`/api/articles/${older}`, { method: "DELETE" })).status, 204, "deleted");
  await page.goto(`${h.baseUrl}/read`);
  await reading(newer, "最新的筆記", "the first once the last one is gone");
  await page.context().close();
}

/** the tree lists articles newest made first; its 排序 menu also has 最近修改 and 名稱, each either way round, kept on this device */
async function articleOrder(h: Harness, owner: Page) {
  const folderId = (await (await h.api("/api/folders", { method: "POST", body: JSON.stringify({ name: "排序資料夾" }) })).json()).id as string;
  await h.api("/api/folders", { method: "POST", body: JSON.stringify({ name: "子排序", parentId: folderId }) });
  const made: { id: string; version: number }[] = [];
  for (const title of ["Alpha", "Charlie", "Bravo"]) {
    made.push(await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title, body: "x", folderId }) })).json());
    await owner.waitForTimeout(20);
  }

  await owner.goto(`${h.baseUrl}/read`);
  const tree = owner.getByRole("navigation", { name: "目錄" });
  const row = owner.locator(".tree-row.tree-folder", { has: owner.locator(".tree-name", { hasText: /^排序資料夾$/ }) });
  const item = tree.getByRole("treeitem").filter({ has: row }).last();
  await visible(item);
  if ((await item.getAttribute("aria-expanded")) !== "true") await row.click();
  const titles = () => item.locator(".tree-article .tree-name").allTextContents();
  const pick = async (label: string) => {
    await tree.getByRole("button", { name: /^文章排序/ }).click();
    await tree.getByRole("menuitem", { name: label }).click();
  };

  // 1. newest made first, folders before articles as ever
  await eventually(titles, ["Bravo", "Charlie", "Alpha"], "newest made first");
  await visible(tree.getByRole("button", { name: "文章排序：建立日期，新到舊" }));
  equal(await item.locator(".tree-row .tree-name").nth(1).textContent(), "子排序", "the folder before the articles");

  if (SHOTS) {
    await tree.getByRole("button", { name: /^文章排序/ }).click();
    await owner.screenshot({ path: `${SHOTS}/reader-article-order.png` });
    await owner.keyboard.press("Escape");
  }

  // 2. 舊到新 turns it round; 名稱: by name, A to Z (another order starts the usual way), Z 到 A turns it round
  await pick("舊到新");
  await eventually(titles, ["Alpha", "Charlie", "Bravo"], "oldest made first");
  await visible(tree.getByRole("button", { name: "文章排序：建立日期，舊到新" }));
  await pick("名稱");
  await eventually(titles, ["Alpha", "Bravo", "Charlie"], "by name");
  await pick("Z 到 A");
  await eventually(titles, ["Charlie", "Bravo", "Alpha"], "by name, Z to A");
  await visible(tree.getByRole("button", { name: "文章排序：名稱，Z 到 A" }));
  // 最近修改: the article just edited comes first
  await pick("最近修改");
  await h.api(`/api/articles/${made[0]!.id}`, { method: "PATCH", body: JSON.stringify({ title: "Alpha", body: "edited", base: made[0]!.version }) });
  await tree.getByRole("button", { name: "重新整理目錄" }).click();
  await eventually(titles, ["Alpha", "Bravo", "Charlie"], "the one just edited first");

  // 3. kept on this device
  await owner.reload();
  await visible(item);
  if ((await item.getAttribute("aria-expanded")) !== "true") await row.click();
  await visible(tree.getByRole("button", { name: "文章排序：最近修改，新到舊" }));
  await eventually(titles, ["Alpha", "Bravo", "Charlie"], "still by last edit after a reload");
  await pick("舊到新");
  await eventually(titles, ["Charlie", "Bravo", "Alpha"], "the one just edited last");
  await owner.reload();
  await visible(item);
  if ((await item.getAttribute("aria-expanded")) !== "true") await row.click();
  await visible(tree.getByRole("button", { name: "文章排序：最近修改，舊到新" }));
  await eventually(titles, ["Charlie", "Bravo", "Alpha"], "still the other way round after a reload");
  await pick("建立日期");
  await visible(tree.getByRole("button", { name: "文章排序：建立日期，新到舊" }));
}

/** the top folders keep the order set from their ⋯ (往上移, 往下移), on the server: every device sees it */
async function folderOrder(h: Harness, owner: Page) {
  await owner.goto(`${h.baseUrl}/read`);
  const tree = owner.getByRole("navigation", { name: "目錄" });
  await visible(tree.locator(".tree-unfiled"));
  const topNames = (t: Locator) => t.locator(".tree-top-row .tree-name").allTextContents();
  const stored = async () => {
    const all = (await (await h.api("/api/folders")).json()) as { name: string; parentId?: string; position?: number }[];
    return all.filter((f) => !f.parentId).sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity)).map((f) => f.name);
  };
  const menuOf = async (name: string) => {
    const row = tree.locator(".tree-row.tree-folder", { has: owner.locator(".tree-name", { hasText: new RegExp(`^${name}$`) }) });
    await row.hover();
    await tree.getByRole("button", { name: `${name} 的選單`, exact: true }).click();
    await visible(tree.getByRole("menuitem", { name: "刪除" }));
    const items = await tree.getByRole("menuitem").allTextContents();
    return { items, pick: (label: string) => tree.getByRole("menuitem", { name: label, exact: true }).click(),
      close: async () => { await owner.keyboard.press("Escape"); await gone(tree.getByRole("menuitem").first()); } };
  };

  // 3. a new top folder goes last
  await tree.getByRole("button", { name: "新增", exact: true }).click();
  await tree.getByRole("menuitem", { name: "資料夾" }).click();
  const rename = tree.getByRole("textbox", { name: "資料夾名稱" });
  await rename.fill("順序測試");
  await rename.press("Enter");
  await visible(tree.getByText("順序測試", { exact: true }));
  const first = ["未分類", ...(await stored())];
  await eventually(() => topNames(tree), first, "the tree shows the stored order, 未分類 first");
  equal(first.at(-1), "順序測試", "a new top folder is the last");
  if (first.length < 4) throw new Error(`too few top folders to order: ${first.join()}`);

  // 1. 往上移, then 往下移: it trades places with its neighbour, kept after a reload
  let menu = await menuOf("順序測試");
  equal(menu.items.includes("往下移"), false, "the last one has no 往下移");
  await menu.pick("往上移");
  const up = [...first];
  [up[up.length - 2], up[up.length - 1]] = [up[up.length - 1]!, up[up.length - 2]!];
  await eventually(() => topNames(tree), up, "moved a place up");
  await eventually(async () => ["未分類", ...(await stored())], up, "the order stored");
  const neighbour = up.at(-1)!;
  menu = await menuOf(neighbour);
  await menu.pick("往上移");
  await eventually(() => topNames(tree), [...first.slice(0, -2), neighbour, "順序測試"], "順序測試 last again");
  menu = await menuOf(first[1]!);
  await menu.pick("往下移");
  const down = [...first.slice(0, -2), neighbour, "順序測試"];
  [down[1], down[2]] = [down[2]!, down[1]!];
  await eventually(() => topNames(tree), down, "the first folder moved a place down");
  await owner.reload();
  await visible(tree.locator(".tree-unfiled"));
  await eventually(() => topNames(tree), down, "the order kept after a reload");

  // 2. the first has no 往上移, the last no 往下移; 未分類 stays on top and has no menu to move it
  menu = await menuOf(down[1]!);
  equal(menu.items.includes("往上移"), false, "the first has no 往上移");
  equal(menu.items.includes("往下移"), true, "the first goes down");
  await menu.close();
  menu = await menuOf(down.at(-1)!);
  equal(menu.items.includes("往下移"), false, "the last has no 往下移");
  equal(menu.items.includes("往上移"), true, "the last goes up");
  await menu.close();

  // 5. a subfolder keeps its place by name and is not moved up or down
  const parent = (await (await h.api("/api/folders")).json() as { id: string; name: string }[]).find((f) => f.name === "順序測試")!.id;
  for (const name of ["學習", "心理學"]) {
    await h.api("/api/folders", { method: "POST", body: JSON.stringify({ name, parentId: parent }) });
  }
  await owner.reload();
  const parentRow = owner.locator(".tree-row.tree-folder", { has: owner.locator(".tree-name", { hasText: /^順序測試$/ }) });
  const parentItem = tree.getByRole("treeitem").filter({ has: parentRow }).last();
  await visible(parentItem);
  if ((await parentItem.getAttribute("aria-expanded")) !== "true") await parentRow.click();
  await eventually(() => parentItem.locator('[role="group"] .tree-folder .tree-name').allTextContents(),
    ["心理學", "學習"].sort((a, b) => a.localeCompare(b, "zh-Hant")), "subfolders by name");
  menu = await menuOf("學習");
  equal(menu.items.includes("往上移") || menu.items.includes("往下移"), false, "a subfolder is not moved up or down");
  await menu.close();
  await eventually(() => topNames(tree), down, "subfolders do not change the top order");

  // 6. the articles' order leaves the folders' alone
  for (const label of ["名稱", "最近修改", "建立日期"]) {
    await tree.getByRole("button", { name: /^文章排序/ }).click();
    await tree.getByRole("menuitem", { name: label }).click();
    await eventually(() => topNames(tree), down, `articles by ${label}: the folders as they were`);
  }

  // 4. another device (a browser of its own) sees the same order
  const other = await h.newPage({ loggedIn: true });
  await other.goto(`${h.baseUrl}/read`);
  const otherTree = other.getByRole("navigation", { name: "目錄" });
  await visible(otherTree.locator(".tree-unfiled"));
  await eventually(() => topNames(otherTree), down, "the same order on another device");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-folder-order.png` });
  await other.context().close();
}

/** a folder's icon takes a colour from its ⋯, its own (not its subfolders'), kept when it moves; on a phone too */
async function folderColors(h: Harness, owner: Page) {
  const make = async (name: string, parentId?: string) =>
    (await (await h.api("/api/folders", { method: "POST", body: JSON.stringify({ name, parentId }) })).json()).id as string;
  const colored = await make("上色資料夾");
  await make("子資料夾", colored);
  const destination = await make("目的地資料夾");
  const folder = async (id: string) =>
    ((await (await h.api("/api/folders")).json()) as { id: string; parentId?: string; color?: string; icon?: string }[]).find((f) => f.id === id);

  const iconOf = (tree: Locator, name: string) =>
    tree.locator(".tree-row.tree-folder", { has: tree.page().locator(".tree-name", { hasText: new RegExp(`^${name}$`) }) }).locator(".tree-icon");
  const colorOf = (icon: Locator) => icon.evaluate((el) => getComputedStyle(el).color);
  /** from ⋯ 外觀…: a colour, or (group 圖示) an icon */
  const pick = async (page: Page, tree: Locator, name: string, choice: string, group: "顏色" | "圖示" = "顏色") => {
    await tree.locator(".tree-row.tree-folder", { hasText: name }).first().hover();
    await tree.getByRole("button", { name: `${name} 的選單`, exact: true }).click();
    await tree.getByRole("menuitem", { name: "外觀…" }).click();
    const dialog = page.getByRole("dialog", { name: "資料夾外觀" });
    await dialog.getByRole("radiogroup", { name: group }).getByRole("radio", { name: choice, exact: true }).click();
    // the dialog stays open after a pick (a colour and an icon in one go), 完成 closes it
    await dialog.getByRole("button", { name: "完成" }).click();
    await gone(dialog);
  };
  const drawnOf = (icon: Locator) => icon.locator("svg path").getAttribute("d");

  /** opens a folder, unless it is open */
  const open = async (tree: Locator, name: string) => {
    const row = tree.page().locator(".tree-row.tree-folder", { has: tree.page().locator(".tree-name", { hasText: new RegExp(`^${name}$`) }) });
    const item = tree.getByRole("treeitem").filter({ has: row }).last();
    await visible(item);
    if ((await item.getAttribute("aria-expanded")) !== "true") await item.locator(".tree-row").first().click();
  };

  await owner.goto(`${h.baseUrl}/read`);
  const tree = owner.getByRole("navigation", { name: "目錄" });
  await visible(iconOf(tree, "上色資料夾"));
  const plain = await colorOf(iconOf(tree, "目的地資料夾"));

  // 1. blue, from ⋯ 外觀…: the icon turns blue, and stays so after a reload
  await pick(owner, tree, "上色資料夾", "藍");
  await eventually(async () => (await folder(colored))?.color, "blue", "the colour stored");
  equal(await iconOf(tree, "上色資料夾").getAttribute("data-color"), "blue", "the icon is blue");
  const blue = await colorOf(iconOf(tree, "上色資料夾"));
  if (blue === plain) throw new Error(`a blue folder looks like any other: ${blue}`);
  await owner.reload();
  await visible(iconOf(tree, "上色資料夾"));
  equal(await colorOf(iconOf(tree, "上色資料夾")), blue, "still blue after a reload");
  // the one chosen is checked
  await tree.locator(".tree-row.tree-folder", { hasText: "上色資料夾" }).hover();
  await tree.getByRole("button", { name: "上色資料夾 的選單", exact: true }).click();
  await tree.getByRole("menuitem", { name: "外觀…" }).click();
  const dialog = owner.getByRole("dialog", { name: "資料夾外觀" });
  equal(await dialog.getByRole("radiogroup", { name: "顏色" }).getByRole("radio", { checked: true }).getAttribute("aria-label"), "藍", "the colour it has is checked");
  equal(await dialog.getByRole("radiogroup", { name: "圖示" }).getByRole("radio", { checked: true }).getAttribute("aria-label"), "資料夾", "the usual icon is checked");
  if (SHOTS) { await owner.waitForTimeout(400); await owner.screenshot({ path: `${SHOTS}/reader-folder-color-dialog.png` }); }
  await owner.keyboard.press("Escape");
  await gone(dialog);

  // 2. 無: the usual icon again, after a reload too
  await pick(owner, tree, "上色資料夾", "無");
  await eventually(async () => (await folder(colored))?.color ?? null, null, "the colour taken off");
  equal(await colorOf(iconOf(tree, "上色資料夾")), plain, "the usual colour again");
  await owner.reload();
  await visible(iconOf(tree, "上色資料夾"));
  equal(await iconOf(tree, "上色資料夾").getAttribute("data-color"), null, "no colour after a reload");

  // 3. a red folder's subfolder keeps the usual colour
  await pick(owner, tree, "上色資料夾", "紅");
  await eventually(async () => (await folder(colored))?.color, "red", "red stored");
  await tree.locator(".tree-row.tree-folder", { hasText: "上色資料夾" }).click();
  await visible(iconOf(tree, "子資料夾"));
  equal(await colorOf(iconOf(tree, "子資料夾")), plain, "the subfolder is not red");
  const red = await colorOf(iconOf(tree, "上色資料夾"));
  if (red === plain || red === blue) throw new Error(`red looks like another colour: ${red}`);

  // 4. dragged into another folder, it is still red
  await tree.locator(".tree-row.tree-folder", { hasText: "上色資料夾" }).dragTo(tree.locator(".tree-row.tree-folder", { hasText: "目的地資料夾" }));
  await eventually(async () => { const f = await folder(colored); return [f?.parentId, f?.color]; }, [destination, "red"], "moved, still red");
  await owner.reload();
  await open(tree, "目的地資料夾");
  await visible(iconOf(tree, "上色資料夾"));
  equal(await colorOf(iconOf(tree, "上色資料夾")), red, "red where it went");

  // icons. 1. 書 from 外觀…: the tree draws a book instead of the folder, after a reload too
  const usual = await drawnOf(iconOf(tree, "目的地資料夾"));
  await pick(owner, tree, "上色資料夾", "書", "圖示");
  await eventually(async () => (await folder(colored))?.icon, "book", "the icon stored");
  equal(await iconOf(tree, "上色資料夾").getAttribute("data-icon"), "book", "a book in the tree");
  const book = await drawnOf(iconOf(tree, "上色資料夾"));
  if (book === usual) throw new Error("a book is drawn as the usual folder");
  await owner.reload();
  await open(tree, "目的地資料夾");
  await visible(iconOf(tree, "上色資料夾"));
  equal(await drawnOf(iconOf(tree, "上色資料夾")), book, "still a book after a reload");
  // 3. with its colour: a red book
  equal(await colorOf(iconOf(tree, "上色資料夾")), red, "the book is red");
  equal((await folder(colored))?.color, "red", "the colour kept beside the icon");
  // 4. its subfolder keeps the usual icon
  await open(tree, "上色資料夾");
  await visible(iconOf(tree, "子資料夾"));
  equal([await iconOf(tree, "子資料夾").getAttribute("data-icon"), await drawnOf(iconOf(tree, "子資料夾"))], [null, usual], "the subfolder keeps the folder");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-folder-icons.png` });
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-folder-colors.png` });

  // 5. a phone's tree shows the colours, and its ⋯ sets one
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/read`);
  await phone.getByRole("button", { name: "目錄" }).click();
  const phoneTree = phone.getByRole("navigation", { name: "目錄" });
  await visible(iconOf(phoneTree, "目的地資料夾"));
  await pick(phone, phoneTree, "目的地資料夾", "綠");
  await eventually(async () => (await folder(destination))?.color, "green", "green set on a phone");
  equal(await iconOf(phoneTree, "目的地資料夾").getAttribute("data-color"), "green", "green on the phone's tree");
  await open(phoneTree, "目的地資料夾");
  equal(await iconOf(phoneTree, "上色資料夾").getAttribute("data-color"), "red", "red on the phone's tree");
  // icons. 5. the phone's tree draws the book, and its ⋯ gives a folder a star
  equal(await iconOf(phoneTree, "上色資料夾").getAttribute("data-icon"), "book", "a book on the phone's tree");
  await pick(phone, phoneTree, "目的地資料夾", "星星", "圖示");
  await eventually(async () => (await folder(destination))?.icon, "star", "a star set on a phone");
  equal(await iconOf(phoneTree, "目的地資料夾").getAttribute("data-icon"), "star", "a star on the phone's tree");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/reader-folder-colors-phone.png` });
  await phone.context().close();

  // icons. 2. 資料夾 brings back the usual icon
  await owner.reload();
  await open(tree, "目的地資料夾");
  await visible(iconOf(tree, "上色資料夾"));
  await pick(owner, tree, "上色資料夾", "資料夾", "圖示");
  await eventually(async () => (await folder(colored))?.icon ?? null, null, "the icon taken off");
  equal([await iconOf(tree, "上色資料夾").getAttribute("data-icon"), await drawnOf(iconOf(tree, "上色資料夾"))], [null, usual], "the usual folder again");

  // code blocks are colored by their language (```python, ```ts), the words themselves unchanged
  const code = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({
    title: "程式碼", body: "Python：\n\n```python\nclass Replenish:\n    def run(self):\n        return \"done\"  # 好了\n```\n\nTypeScript：\n\n```ts\nconst max: number = 30;\n```\n\n沒標語言的：\n\n```\n今天買了菜\n```",
  }) })).json()).id as string;
  await owner.goto(`${h.baseUrl}/read/${code}`);
  const python = owner.locator(".article-body code.language-python");
  await visible(python.locator(".hljs-keyword", { hasText: "class" }));
  await visible(python.locator(".hljs-string", { hasText: '"done"' }));
  await visible(python.locator(".hljs-comment", { hasText: "# 好了" }));
  const ts = owner.locator(".article-body code.language-ts");
  await visible(ts.locator(".hljs-keyword", { hasText: "const" }));
  const inkOf = (l: Locator) => l.evaluate((e) => getComputedStyle(e).color);
  const unmarked = await inkOf(python);
  const [keyword, text, comment] = [await inkOf(python.locator(".hljs-keyword").first()),
    await inkOf(python.locator(".hljs-string").first()), await inkOf(python.locator(".hljs-comment").first())];
  if (new Set([unmarked, keyword, text, comment]).size !== 4) throw new Error(`code not colored: ${[unmarked, keyword, text, comment]}`);
  equal(await python.textContent(), 'class Replenish:\n    def run(self):\n        return "done"  # 好了\n', "the code's words unchanged");
  equal(await owner.locator(".article-body pre code").nth(2).locator("span").count(), 0, "plain words left plain");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/reader-code.png` });
}

/** an article's title and headings are in its text's font (ADR 0081): a phone has no serif Chinese font, so a serif title
 *  looked one way on a computer and another on a phone */
async function headingFont(h: Harness) {
  const headed = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({
    title: "上下文工程", body: "## 2.1 上下文\n\n內文的字。\n\n### 2.2 Agent 如何呼叫大模型\n\n還是內文。",
  }) })).json()).id as string;
  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/read/${headed}`);
  await visible(page.locator(".article-body h3"));
  const fontOf = (l: Locator) => l.evaluate((e) => getComputedStyle(e).fontFamily);
  const bodyFont = await fontOf(page.locator(".article-body p").first());
  for (const [what, l] of [["title", page.locator(".article-title")], ["h2", page.locator(".article-body h2")],
    ["h3", page.locator(".article-body h3")]] as const) equal(await fontOf(l), bodyFont, `the ${what} is in the text's font`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/reader-headings.png` });
  await page.getByRole("button", { name: "編輯", exact: true }).click();
  const titleInput = page.getByRole("textbox", { name: "標題" });
  await visible(titleInput);
  equal(await fontOf(titleInput), bodyFont, "the title being edited is in the text's font");
  await page.context().close();
}
