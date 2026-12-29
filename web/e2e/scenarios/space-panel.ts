import { loopDiagramOf, loopItemsOf, mindNodesOf, mindOutline, mindTree, type ArticleRecord } from "@think/shared";
import type { Locator, Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import { makePdf } from "../book-fixtures";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { card, createSpace, getElements, keepAiKeys, putElements, uploadEbook } from "../fixtures";
import type { Harness } from "../harness";
import { selectWords } from "../highlight-helpers";

const BODY = "系統一很快，幾乎不費力。\n\n系統二很慢，需要專注。";
const texts = async (h: Harness, s: string) => (await getElements(h, s)).map((e) => e.text).sort();
const article = async (h: Harness, title: string, body: string) =>
  (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title, body }) })).json()) as ArticleRecord;
const SHOTS = process.env.E2E_SHOTS;
const panelOf = (page: Page) => page.getByRole("complementary", { name: "旁邊的面板" });
/** a panel is as narrow as a phone to Excalidraw: its card buttons open from ＋ */
async function addSticky(page: Page) {
  // the 問 AI button keeps clear of the panel, whose ＋ is at its bottom right
  const fab = (await page.getByRole("button", { name: "問 AI", exact: true }).boundingBox())!;
  const panel = (await panelOf(page).boundingBox())!;
  if (fab.x + fab.width > panel.x) throw new Error(`the 問 AI button over the panel: ${JSON.stringify({ fab, panel })}`);
  await panelOf(page).getByRole("button", { name: "新增卡片" }).click();
  await page.getByRole("menuitem", { name: "新增便利貼" }).click();
}

/** Excalidraw comes with the free board's code (as perf.ts tells it) */
const isExcalidraw = (url: string) => /\/CanvasPage-[\w-]+\.js$|excalidraw/i.test(new URL(url).pathname);
const outline = async (h: Harness, id: string) => {
  const tree = mindTree(mindNodesOf(await getElements(h, id)));
  return tree ? mindOutline(tree) : "";
};
/** a node of the mind map in the panel, by its words */
const nodeIn = (panel: Locator, text: string) => panel.locator(".mind-node").filter({ has: panel.page().locator(".mind-words", { hasText: text }) });
const typing = (page: Page) => page.waitForFunction(() => !!document.activeElement?.closest(".mind-editor .tiptap"), null, { timeout: 10_000 });
const mapFocused = (page: Page) => page.waitForFunction(() => document.activeElement?.classList.contains("mind-viewport"), null, { timeout: 5000 });
async function newMap(h: Harness, name: string): Promise<{ id: string; centre: string }> {
  const res = await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name, kind: "mindmap" }) });
  const { id } = await res.json() as { id: string };
  const centre = mindNodesOf(await getElements(h, id)).find((n) => n.data.parent === null)!;
  return { id, centre: centre.id };
}

export async function run(h: Harness) {
  const club = await createSpace(h, "讀書會");
  const work = await createSpace(h, "工作");
  const first = await article(h, "雙系統理論", BODY);
  const second = await article(h, "原子習慣筆記", "習慣是複利。");
  const owner = await h.newPage({ loggedIn: true });
  const panel = panelOf(owner);

  // 1. beside an article, the panel opens at the list of spaces, and the tree goes to make room for it
  await owner.goto(`${h.baseUrl}/read/${first.id}`);
  const body = owner.locator(".article-read .article-body");
  await visible(body.getByText("系統二很慢"));
  await visible(owner.locator(".reader-tree"));
  // Excalidraw is not read until the panel is opened
  equal(await owner.evaluate(() => document.querySelector(".excalidraw") === null), true, "no canvas before the panel");
  await owner.getByRole("button", { name: "在旁邊打開", exact: true }).click();
  await visible(panel.getByRole("button", { name: "工作（白板）" }));
  await owner.locator(".reader-tree").waitFor({ state: "hidden" });
  equal(await panel.getByRole("button", { name: "新增白板" }).count(), 0, "no 新增白板 in the panel");
  await panel.getByRole("button", { name: "讀書會（白板）" }).click();
  await visible(panel.locator(".excalidraw"));
  // the bar names the board; the canvas's own title is only its menu, ⋯
  equal(await panel.locator(".canvas-title .space-name").count(), 0, "the name only once");
  await panel.getByRole("button", { name: "白板選單" }).click();
  await visible(owner.getByRole("menuitem", { name: "編輯白板…" }));
  await owner.keyboard.press("Escape");
  const box = (await panel.boundingBox())!;
  equal(box.x > 700 && box.x + box.width <= 1440, true, `the panel is at the right: ${JSON.stringify(box)}`);

  // 2. a sticky note added in the panel is saved to its space
  await addSticky(owner);
  await panel.locator(".card-editor .tiptap").fill("邊讀邊想");
  await owner.keyboard.press("Escape");
  await eventually(() => texts(h, club), ["邊讀邊想"], "the sticky saved");

  // 3. 放進白板 puts the selected words straight into the panel's space, with no dialog; 送到… still asks where
  await selectWords(body, "系統一很快");
  const menu = owner.getByRole("toolbar", { name: "畫線" });
  await visible(menu.getByRole("button", { name: "放進白板" }));
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/highlight-menu-panel.png` });
  equal(await menu.getByRole("button").allTextContents(), ["", "", "", "", "放進白板", "送到…"], "the board beside it first");
  await menu.getByRole("button", { name: "放進白板" }).click();
  await visible(panel.locator(".card.quote", { hasText: "系統一很快" }));
  equal(await owner.getByRole("dialog", { name: "送到" }).count(), 0, "no dialog");
  await eventually(async () => (await getElements(h, club)).filter((e) => e.kind === "quote").length, 1, "the highlight's card saved");

  // 4. the article's links and outline open over the panel
  await owner.getByRole("button", { name: "被提到、畫線與大綱" }).click();
  await visible(owner.locator(".reader-side"));
  await owner.getByRole("button", { name: "被提到、畫線與大綱" }).click();

  // 4b. the line beside it, dragged, makes it wider, and the width is kept
  const line = (await owner.locator(".space-panel-divider").boundingBox())!;
  await owner.mouse.move(line.x + line.width / 2, 400);
  await owner.mouse.down();
  await owner.mouse.move(800, 400, { steps: 6 });
  await owner.mouse.up();
  await eventually(async () => Math.round((await panel.boundingBox())!.width), 640, "the panel is wider");
  equal(await owner.evaluate(() => localStorage.getItem("think.spacePanelWidth")), "640", "its width kept");

  // 5. another article read in the tab: the panel stays, at the same space
  await owner.goto(`${h.baseUrl}/read/${second.id}`);
  await visible(owner.locator(".article-read").getByText("習慣是複利"));
  await visible(panel.locator(".card", { hasText: "邊讀邊想" }));

  // 6. its search opens another space in the panel
  await panel.getByRole("button", { name: "搜尋" }).first().click();
  const search = owner.getByRole("dialog", { name: "搜尋" });
  await search.getByRole("searchbox", { name: "搜尋" }).fill("工作");
  await search.getByText("工作", { exact: true }).first().click();
  await gone(search);
  await eventually(() => panel.locator(".space-switch-name").textContent(), "工作", "the panel shows 工作");
  equal(new URL(owner.url()).pathname, `/read/${second.id}`, "the article stays");

  // 7. closed: the tree comes back; opened again, in a new tab too, it is at the space last opened; 換 space lists them
  equal(await owner.getByRole("button", { name: "在旁邊打開", exact: true }).getAttribute("aria-pressed"), "true", "白板 is pressed while open");
  await panel.getByRole("button", { name: "收起面板" }).click();
  await gone(panel);
  await visible(owner.locator(".reader-tree"));
  await owner.evaluate(() => sessionStorage.clear());
  await owner.reload();
  await visible(owner.locator(".article-read").getByText("習慣是複利"));
  await gone(panel);
  await owner.getByRole("button", { name: "在旁邊打開", exact: true }).click();
  await visible(panel.locator(".excalidraw"));
  equal(await panel.locator(".space-switch-name").textContent(), "工作", "opened at the space last opened");
  // the name opens the list over the board, which stays open beneath it: searched, Enter opens the first one found
  await panel.getByRole("button", { name: "換白板或文章" }).click();
  await panel.getByRole("searchbox", { name: "搜尋白板與文章" }).fill("讀書");
  await eventually(() => panel.locator(".panel-picker-name").allTextContents(), ["讀書會"], "searched");
  equal(await panel.locator(".excalidraw").count(), 1, "the board stays beneath the list");
  await owner.keyboard.press("Enter");
  await eventually(() => panel.locator(".space-switch-name").textContent(), "讀書會", "the panel shows 讀書會");
  await eventually(() => panel.locator(".space-switch-name").textContent(), "讀書會", "the bar names it");
  await gone(panel.locator(".panel-picker"));
  // Esc closes the list, back to the board
  await panel.getByRole("button", { name: "換白板或文章" }).click();
  await visible(panel.getByRole("button", { name: "工作（白板）" }));
  await owner.keyboard.press("Escape");
  await gone(panel.locator(".panel-picker"));
  await panel.getByRole("button", { name: "換白板或文章" }).click();

  // 8. beside a book too, kept as the tab goes from the article to it
  await panel.getByRole("button", { name: "工作（白板）" }).click();
  await visible(panel.locator(".excalidraw"));
  const book = await uploadEbook(h, makePdf({ pages: 3, title: "快思慢想" }), { title: "快思慢想" });
  await owner.goto(`${h.baseUrl}/books/${book.id}`);
  await visible(owner.locator(".page[data-page-number='1'] .textLayer span").first());
  await visible(panel.locator(".excalidraw"));
  equal(await panel.locator(".space-switch-name").textContent(), "工作", "the same space beside the book");
  // the book's bar is only as wide as the book, and the panel stands beside it from the top (2026-12-15, Paul's ask):
  // the two heads at one height
  const bookBar = (await owner.locator(".book-bar").boundingBox())!;
  const head = (await panel.locator(".space-panel-bar").boundingBox())!;
  if (bookBar.x + bookBar.width > head.x) throw new Error(`the book's bar under the panel: ${JSON.stringify({ bookBar, head })}`);
  equal(Math.round(head.y), Math.round(bookBar.y), "the panel's head beside the book's bar, at the top");
  equal(Math.round(head.height), Math.round(bookBar.height), "the two heads as tall");
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/book-panel.png` });
  await addSticky(owner);
  await panel.locator(".card-editor .tiptap").fill("書旁的筆記");
  await owner.keyboard.press("Escape");
  await eventually(() => texts(h, work), ["書旁的筆記"], "the book's sticky saved");

  await mindMapsInThePanel(h, first, second);
  await loopDiagramsInThePanel(h, first);
  await articlesInThePanel(h);
  await editingInThePanel(h);

  // 9. no panel on a narrower screen
  await owner.setViewportSize({ width: 1000, height: 800 });
  await gone(panel);
  equal(await owner.getByRole("button", { name: "在旁邊打開", exact: true }).count(), 0, "no Space button");
}

/**
 * A mind map in the panel (docs/superpowers/specs/2026-11-26-mindmap-reading-panel-design.md): listed and opened there
 * with no Excalidraw, edited and saved, 送到白板 still asking with its dialog of free boards, kept as another article is
 * read, what is typed saved before another board shows, mentions and search opening through the panel, a new mind map
 * made in it, no AI of its own (問 AI is on the article), and the map opened again where it was left.
 */
async function mindMapsInThePanel(h: Harness, first: ArticleRecord, second: ArticleRecord) {
  const { id: map, centre } = await newMap(h, "原子習慣地圖");
  await putElements(h, map, [
    { id: "loopNode", kind: "node", text: "習慣迴圈", data: { type: "mind", parent: centre, order: "a0", folded: true } },
    { id: "cueNode", kind: "node", text: "提示", data: { type: "mind", parent: "loopNode", order: "a0" } },
    { id: "readNode", kind: "node", text: `見 [[${first.id}|雙系統理論]]`, data: { type: "mind", parent: centre, order: "a1" } },
  ]);
  const links = await createSpace(h, "連結");
  await putElements(h, links, [card("sticky", "看 [[cueNode|提示]]", { x: 0, y: 0 })]);
  // a tab of its own, which has never shown a free board
  const page = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  const excalidraw: string[] = [];
  page.on("request", (r) => { if (isExcalidraw(r.url())) excalidraw.push(r.url()); });
  const panel = panelOf(page);

  // 10. the list names the mind map; picked, it opens in the panel in its own editor: no Excalidraw downloaded
  await page.goto(`${h.baseUrl}/read/${first.id}`);
  const body = page.locator(".article-read .article-body");
  await visible(body.getByText("系統二很慢"));
  await page.getByRole("button", { name: "在旁邊打開", exact: true }).click();
  const listed = panel.getByRole("button", { name: "原子習慣地圖（心智圖）" });
  await visible(listed);
  equal(await listed.locator(".panel-picker-meta").textContent().then((m) => m?.split(" · ")[0]), "心智圖", "the list says 心智圖");
  await listed.click();
  await visible(panel.locator(".mind-node.centre", { hasText: "原子習慣地圖" }));
  equal(await panel.getByRole("button", { name: "所有白板" }).count(), 0, "no ← in the panel");
  equal(await page.locator(".excalidraw").count(), 0, "no canvas");
  equal(excalidraw, [], "a mind map in the panel downloads no Excalidraw");

  // 11. edited there: Tab a child, Enter a sibling, saved; the article stays where it is
  await panel.locator(".mind-node.centre").click();
  await page.keyboard.press("Tab");
  await typing(page);
  await page.keyboard.type("邊讀邊整理");
  await page.keyboard.press("Enter");
  await mapFocused(page);
  await page.keyboard.press("Enter");
  await typing(page);
  await page.keyboard.type("第二點");
  await page.keyboard.press("Enter");
  await eventually(() => outline(h, map),
    `- 原子習慣地圖\n  - 習慣迴圈\n    - 提示\n  - 見 [[${first.id}|雙系統理論]]\n  - 邊讀邊整理\n  - 第二點\n`, "the map saved");
  equal(new URL(page.url()).pathname, `/read/${first.id}`, "the article stays");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/space-panel-mindmap.png` });
  // the panel at its narrowest, a main branch selected: its tools wrap to more lines, and 資訊 opens below them all
  const divider = page.locator(".space-panel-divider");
  await divider.focus();
  for (let i = 0; i < 6; i++) await divider.press("ArrowRight");
  await eventually(async () => Math.round((await panel.boundingBox())!.width), 360, "the panel at its narrowest");
  await nodeIn(panel, "習慣迴圈").click();
  await visible(panel.getByRole("button", { name: "收合" }).or(panel.getByRole("button", { name: "展開" })));
  await panel.getByRole("button", { name: "資訊" }).click();
  const info = panel.getByRole("complementary", { name: "資訊" });
  await visible(info);
  const tools = (await panel.locator(".mind-tools").boundingBox())!;
  equal(tools.height > 45, true, `the tools wrapped: ${tools.height}`);
  await eventually(async () => tools.y + tools.height <= (await info.boundingBox())!.y, true, "資訊 opens below the tools");
  await panel.getByRole("button", { name: "資訊" }).click();
  await gone(info);
  for (let i = 0; i < 5; i++) await divider.press("ArrowLeft");
  await eventually(async () => Math.round((await panel.boundingBox())!.width), 520, "the panel as wide as it was");

  // 12. 送到… with a mind map open: no 放進白板 (a map holds no highlights); its dialog asks, listing the free boards
  // alone; nothing goes on the map
  await selectWords(body, "需要專注");
  equal(await page.getByRole("toolbar", { name: "畫線" }).getByRole("button", { name: "放進白板" }).count(), 0, "nothing to put it in beside");
  await page.getByRole("toolbar", { name: "畫線" }).getByRole("button", { name: "送到…" }).click();
  const send = page.getByRole("dialog", { name: "送到" });
  await visible(send);
  // the list comes in after the dialog opens
  await eventually(async () => (await send.locator("option").allTextContents()).includes("讀書會"), true, "the free boards listed");
  const boards = await send.locator("option").allTextContents();
  equal(boards.includes("原子習慣地圖"), false, `no mind map to send to: ${boards.join("、")}`);
  await send.getByRole("button", { name: "取消" }).click();
  await gone(send);
  equal(mindNodesOf(await getElements(h, map)).length, 6, "nothing put on the map");

  // 13. another article read: the map stays; words being typed are saved before another board shows (the free board
  //     waits while the map's save is held back)
  await page.goto(`${h.baseUrl}/read/${second.id}`);
  await visible(page.locator(".article-read").getByText("習慣是複利"));
  await visible(nodeIn(panel, "第二點"));
  let release!: () => void;
  const held = new Promise<void>((done) => { release = done; });
  let saving = false;
  const saves = `**/api/spaces/${map}/elements`;
  await page.route(saves, async (route) => {
    if (route.request().method() === "PUT") { saving = true; await held; }
    await route.continue();
  });
  await nodeIn(panel, "第二點").click();
  await page.keyboard.press("F2");
  await typing(page);
  await page.keyboard.type("（草稿）");
  await panel.getByRole("button", { name: "換白板或文章" }).click();
  equal(await panel.getByRole("button", { name: "原子習慣地圖（心智圖）" }).locator(".panel-picker-meta").textContent().then((m) => m?.split(" · ")[0]), "心智圖", "the list says 心智圖");
  await panel.getByRole("button", { name: "連結（白板）" }).click();
  await eventually(async () => saving, true, "the map's save sent");
  await page.waitForTimeout(800);
  equal(await panel.locator(".excalidraw").count(), 0, "the free board waits for the map's save");
  release();
  await visible(panel.locator(".excalidraw"));
  equal(mindNodesOf(await getElements(h, map)).some((n) => n.text === "第二點（草稿）"), true, "the words typed saved before the free board showed");
  await page.unroute(saves);

  // 14. a free board's mention of a node behind a folded branch: the map opens in the panel at it, the branch opened
  await panel.locator(".card a.mention", { hasText: "提示" }).click();
  await visible(panel.locator(".mind-node.centre"));
  await eventually(async () => (await nodeIn(panel, "提示").getAttribute("class"))?.includes("selected"), true, "the node selected");
  equal(new URL(page.url()).pathname, `/read/${second.id}`, "the article stays");

  // 15. a node's mention of an article opens it beside the panel; the map's own search opens a board in the panel
  await nodeIn(panel, "雙系統理論").locator("a.mention").click();
  await eventually(async () => new URL(page.url()).pathname, `/read/${first.id}`, "the article opened beside the panel");
  await visible(panel.locator(".mind-node.centre", { hasText: "原子習慣地圖" }));
  await panel.getByRole("button", { name: "搜尋" }).first().click();
  const search = page.getByRole("dialog", { name: "搜尋" });
  await search.getByRole("searchbox", { name: "搜尋" }).fill("讀書會");
  await search.getByText("讀書會", { exact: true }).first().click();
  await gone(search);
  await visible(panel.locator(".excalidraw"));
  await eventually(() => panel.locator(".space-switch-name").textContent(), "讀書會", "the panel shows 讀書會");
  equal(new URL(page.url()).pathname, `/read/${first.id}`, "the article stays");

  // 16. the panel makes no boards: one made elsewhere is found by search and opens in it
  await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name: "面板裡的地圖", kind: "mindmap" }) });
  await panel.getByRole("button", { name: "換白板或文章" }).click();
  equal(await panel.getByRole("button", { name: "新增白板" }).count(), 0, "no 新增白板");
  await panel.getByRole("searchbox", { name: "搜尋白板與文章" }).fill("面板裡的地圖");
  await panel.getByRole("button", { name: "面板裡的地圖（心智圖）" }).click();
  await visible(panel.locator(".mind-node.centre", { hasText: "面板裡的地圖" }));

  // 17. a board in the panel has no AI of its own: 問 AI's ✨ is on the article the page shows
  //     (docs/superpowers/specs/2026-12-16-one-ai-entry-design.md)
  equal(await panel.getByRole("button", { name: "AI 生成" }).count(), 0, "no AI 生成 in the panel");

  // 18. closed and opened again, through a reload too: at the mind map last opened
  await panel.getByRole("button", { name: "收起面板" }).click();
  await gone(panel);
  await page.getByRole("button", { name: "在旁邊打開", exact: true }).click();
  await visible(panel.locator(".mind-node.centre", { hasText: "面板裡的地圖" }));
  await page.reload();
  await visible(panel.locator(".mind-node.centre", { hasText: "面板裡的地圖" }));
  equal(excalidraw.length > 0, true, "the free boards opened did download Excalidraw: the check for it sees it");
  await page.context().close();
}

/** a loop diagram's links as the server has them, each 「from +→ to」 */
async function loopLinks(h: Harness, id: string) {
  const d = loopDiagramOf(loopItemsOf(await getElements(h, id)));
  const name = (v: string) => d.byId.get(v)!.text;
  return d.links.map((l) => `${name(l.data.from)} ${l.data.sign}→ ${name(l.data.to)}`).sort();
}

/**
 * A loop diagram in the panel (docs/superpowers/specs/2026-11-26-loop-diagram-design.md): listed and opened there with
 * no Excalidraw, its variables typed and linked into a loop and saved as the article stays, its loops a drawer (the panel
 * is narrow), and a new one made in it
 */
async function loopDiagramsInThePanel(h: Harness, first: ArticleRecord) {
  const res = await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name: "讀書的迴路", kind: "loops" }) });
  const diagram = (await res.json()).id as string;
  const page = await h.newPage({ loggedIn: true });
  const excalidraw: string[] = [];
  page.on("request", (r) => { if (isExcalidraw(r.url())) excalidraw.push(r.url()); });
  const panel = panelOf(page);
  const typing = () => page.waitForFunction(() => !!document.activeElement?.closest(".loop-editor .tiptap"), null, { timeout: 10_000 });

  // 24. the list names the loop diagram; picked, it opens in the panel in its own editor: no Excalidraw downloaded
  await page.goto(`${h.baseUrl}/read/${first.id}`);
  await visible(page.locator(".article-read .article-body").getByText("系統二很慢"));
  await page.getByRole("button", { name: "在旁邊打開", exact: true }).click();
  const listed = panel.getByRole("button", { name: "讀書的迴路（系統循環圖）" });
  await visible(listed);
  equal(await listed.locator(".panel-picker-meta").textContent().then((m) => m?.split(" · ")[0]), "系統循環圖", "the list says 系統循環圖");
  await listed.click();
  await visible(panel.getByText("這張系統循環圖是空的"));
  equal(await panel.getByRole("button", { name: "所有白板" }).count(), 0, "no ← in the panel");

  // 25. edited there: two variables by Tab, the second linked back to the first; saved, the article stays; R1 found and
  //     listed in a drawer (the panel is narrow)
  await panel.getByRole("button", { name: "新增變數" }).click();
  await typing();
  await page.keyboard.type("閱讀量");
  await page.keyboard.press("Tab");
  await typing();
  await page.keyboard.type("想法");
  await page.keyboard.press("Enter");
  await panel.getByRole("button", { name: "連到…" }).click();
  await panel.locator(".loop-var", { hasText: "閱讀量" }).locator(".loop-words").click();
  await eventually(() => loopLinks(h, diagram), ["想法 +→ 閱讀量", "閱讀量 +→ 想法"], "the diagram saved");
  await visible(panel.locator('.loop-mark[data-label="R1"]'));
  await panel.getByRole("button", { name: /^迴路/ }).click();
  await visible(panel.locator(".diagram-dock.drawer").getByRole("dialog", { name: "迴路" }));
  equal(new URL(page.url()).pathname, `/read/${first.id}`, "the article stays");
  equal(excalidraw, [], "a loop diagram in the panel downloads no Excalidraw");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/space-panel-loops.png` });

  // 26. another loop diagram is found by search and opens in it (the panel mounts any other board anew, whatever its kind)
  await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name: "面板裡的迴路", kind: "loops" }) });
  await panel.getByRole("button", { name: "換白板或文章" }).click();
  await panel.getByRole("searchbox", { name: "搜尋白板與文章" }).fill("面板裡的迴路");
  await panel.getByRole("button", { name: "面板裡的迴路（系統循環圖）" }).click();
  await visible(panel.getByText("這張系統循環圖是空的"));
  await eventually(() => panel.locator(".space-switch-name").textContent(), "面板裡的迴路", "the panel shows the new loop diagram");
  equal(excalidraw, [], "still no Excalidraw");
  await page.context().close();
}

/**
 * Another article beside the one read: picked from the panel's 文章 (filtered, the one read greyed out), only read
 * there, what it mentions opening through the panel (a book beside it), mixed with the boards in the name's menu,
 * kept as the tab goes on and opened again where it was, beside a book too, and with no Excalidraw downloaded.
 */
async function articlesInThePanel(h: Harness) {
  const board = await createSpace(h, "旁邊的白板");
  const book = await uploadEbook(h, makePdf({ pages: 2, title: "思考的書" }), { title: "思考的書" });
  const other = await article(h, "被提到的文章", "這篇是被提到的。");
  const side = await article(h, "旁邊讀的筆記",
    `旁邊的內文，看 [[${other.id}|被提到的文章]]、[[${board}|旁邊的白板]] 與 [[${book.id}|思考的書]]。`);
  const doomed = await article(h, "會被刪掉的文章", "很快就沒了。");
  const left = await article(h, "左邊的文章", "左邊正在讀的字。");
  const page = await h.newPage({ loggedIn: true });
  const excalidraw: string[] = [];
  page.on("request", (r) => { if (isExcalidraw(r.url())) excalidraw.push(r.url()); });
  const panel = panelOf(page);
  const leftUrl = `/read/${left.id}`;

  // A1. 在旁邊打開: one list of 全部, 白板 and 文章, searched by what is typed
  await page.goto(`${h.baseUrl}${leftUrl}`);
  await visible(page.locator(".article-read").getByText("左邊正在讀的字"));
  await page.getByRole("button", { name: "在旁邊打開", exact: true }).click();
  equal(await panel.getByRole("tab", { name: "全部" }).getAttribute("aria-selected"), "true", "全部 first");
  await visible(panel.getByRole("button", { name: "旁邊的白板（白板）" }));
  await panel.getByRole("tab", { name: "文章" }).click();
  equal(await panel.getByRole("button", { name: "旁邊的白板（白板）" }).count(), 0, "文章 lists no boards");
  // A7. the article read at the left is greyed out, not picked
  const here = panel.getByRole("button", { name: "左邊的文章（正在讀）" });
  await visible(here);
  equal(await here.isDisabled(), true, "the article read at the left is not picked");
  await panel.getByRole("searchbox", { name: "搜尋白板與文章" }).fill("旁邊讀");
  await eventually(() => panel.locator(".panel-picker-name").allTextContents(), ["旁邊讀的筆記"], "searched");

  // A2. picked: its title and body in the panel; the article at the left, and the address, stay
  await panel.getByRole("button", { name: "旁邊讀的筆記（文章）" }).click();
  await visible(panel.getByRole("heading", { name: "旁邊讀的筆記", level: 1 }));
  await visible(panel.getByText("旁邊的內文", { exact: false }));
  equal(new URL(page.url()).pathname, leftUrl, "the address stays");
  await visible(page.locator(".article-read").getByText("左邊正在讀的字"));
  // A8. 在新分頁開 is the article's own page
  equal(await panel.getByRole("link", { name: "在新分頁開" }).getAttribute("href"), `/read/${side.id}`, "its own page in a new tab");

  // A3. no AI 生成, no highlights made of what is selected in it (編輯 is there: E1–E7)
  equal(await panel.getByRole("button", { name: "AI 生成", exact: true }).count(), 0, "no AI 生成 in the panel");
  await selectWords(panel.locator(".article-body"), "旁邊的內文");
  await page.waitForTimeout(300);
  equal(await page.getByRole("toolbar", { name: "畫線" }).count(), 0, "no highlight menu for the panel's article");
  await page.mouse.click(10, 10);

  // A4. what it mentions: an article and a board in the panel, a book beside it
  await panel.locator(".article-body a.mention", { hasText: "被提到的文章" }).click();
  await visible(panel.getByRole("heading", { name: "被提到的文章", level: 1 }));
  equal(new URL(page.url()).pathname, leftUrl, "still the article at the left");
  // A5. the name's list mixes boards and articles, each named; from an article to a board and back
  await panel.getByRole("button", { name: "換白板或文章" }).click();
  await visible(panel.getByRole("button", { name: "旁邊讀的筆記（文章）" }));
  await visible(panel.getByRole("button", { name: "旁邊的白板（白板）" }));
  equal(await panel.getByRole("button", { name: "被提到的文章（文章）" }).getAttribute("aria-current"), "true", "the one shown is marked");
  equal(await panel.getByRole("button", { name: "左邊的文章（正在讀）" }).isDisabled(), true, "not the article at the left");
  await panel.getByRole("button", { name: "旁邊讀的筆記（文章）" }).click();
  await visible(panel.getByRole("heading", { name: "旁邊讀的筆記", level: 1 }));
  // A11. nothing of Excalidraw came with the articles in the panel
  equal(excalidraw.length, 0, `no Excalidraw for an article in the panel: ${excalidraw.join(", ")}`);
  await panel.locator(".article-body a.mention", { hasText: "旁邊的白板" }).click();
  await eventually(() => panel.locator(".space-switch-name").textContent(), "旁邊的白板", "the board in the panel");
  await panel.getByRole("button", { name: "換白板或文章" }).click();
  await panel.getByRole("button", { name: "旁邊讀的筆記（文章）" }).click();
  await visible(panel.getByRole("heading", { name: "旁邊讀的筆記", level: 1 }));
  await panel.locator(".article-body a.mention", { hasText: "思考的書" }).click();
  await eventually(async () => new URL(page.url()).pathname, `/books/${book.id}`, "the book opens beside the panel");
  await visible(panel.getByRole("heading", { name: "旁邊讀的筆記", level: 1 }));

  // A10. beside a book, the same panel; A6. another article at the left and a reload keep it
  await page.goto(`${h.baseUrl}/read/${other.id}`);
  await visible(page.locator(".article-read").getByText("這篇是被提到的"));
  await visible(panel.getByRole("heading", { name: "旁邊讀的筆記", level: 1 }));
  await page.reload();
  await visible(panel.getByRole("heading", { name: "旁邊讀的筆記", level: 1 }));
  // closed, and opened again in a new tab: at the article last opened in it
  await panel.getByRole("button", { name: "收起面板" }).click();
  await gone(panel);
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(`${h.baseUrl}/books/${book.id}`);
  await visible(page.locator(".page[data-page-number='1'] .textLayer span").first());
  await page.getByRole("button", { name: "在旁邊打開", exact: true }).click();
  await visible(panel.getByRole("heading", { name: "旁邊讀的筆記", level: 1 }));
  // beside a book, any article can be picked
  await panel.getByRole("button", { name: "換白板或文章" }).click();
  await panel.getByRole("tab", { name: "文章" }).click();
  await panel.getByRole("button", { name: "左邊的文章（文章）" }).click();
  await visible(panel.getByText("左邊正在讀的字"));

  // A9. an article deleted while it is open in the panel: told so, and another one can be picked
  await panel.getByRole("button", { name: "換白板或文章" }).click();
  await panel.getByRole("button", { name: "會被刪掉的文章（文章）" }).click();
  await visible(panel.getByText("很快就沒了"));
  await h.api(`/api/articles/${doomed.id}`, { method: "DELETE" });
  await page.reload();
  await visible(panel.getByText("找不到這篇文章，可能已經刪除。"));
  await panel.getByRole("button", { name: "換白板或文章" }).click();
  await panel.getByRole("button", { name: "被提到的文章（文章）" }).click();
  await visible(panel.getByText("這篇是被提到的"));

  equal(excalidraw.length > 0, true, "the free board brought Excalidraw (the check above works)");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/panel-article.png` });
}

/**
 * A markdown article opened beside another article or a book can be edited there (2026-12-11, Paul's ask): the same
 * editor and toolbar, saved on 完成, Ctrl/⌘ S and when it closes; an HTML or PDF article is only read there.
 */
async function editingInThePanel(h: Harness) {
  const note = await article(h, "讀書時的筆記", "");
  const left = await article(h, "正在讀的那篇", "左邊的內文。");
  const kept = await article(h, "留著草稿的筆記", "伺服器上的字。");
  const html = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "網頁文章", body: "<p>只能看的網頁。</p>", format: "html" }) })).json()) as ArticleRecord;
  await article(h, "很長的筆記", Array.from({ length: 60 }, (_, i) => `第 ${i + 1} 段，讀書時記下的重點。`).join("\n\n"));
  const book = await uploadEbook(h, makePdf({ pages: 2, title: "旁邊開筆記的書" }), { title: "旁邊開筆記的書" });
  const page = await h.newPage({ loggedIn: true });
  const panel = panelOf(page);
  const saved = async (id: string) => (await (await h.api(`/api/articles/${id}`)).json()) as ArticleRecord;
  const pick = async (name: string) => {
    await panel.getByRole("button", { name: "換白板或文章" }).click();
    await panel.getByRole("button", { name: `${name}（文章）` }).click();
  };

  // E1. beside a book (Paul's case): an empty note has 編輯, and the editor is in the panel
  await page.goto(`${h.baseUrl}/books/${book.id}`);
  await visible(page.locator(".page[data-page-number='1'] .textLayer span").first());
  // the panel opens at its list (not at what an earlier scenario left in it)
  await page.evaluate(() => { sessionStorage.clear(); localStorage.removeItem("think.spacePanelLast"); });
  await page.getByRole("button", { name: "在旁邊打開", exact: true }).click();
  await panel.getByRole("tab", { name: "文章" }).click();
  await panel.getByRole("button", { name: "讀書時的筆記（文章）" }).click();
  await visible(panel.getByText("這篇還沒有內容。"));
  // 編輯 in the panel's head, beside the article's name (2026-12-15, Paul's ask)
  await visible(panel.locator(".space-panel-bar").getByRole("button", { name: "編輯", exact: true }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/panel-edit-read.png` });
  await panel.getByRole("button", { name: "編輯", exact: true }).click();
  const body = panel.locator(".article-body-editing .ProseMirror");
  await visible(panel.getByRole("textbox", { name: "標題" }));
  await visible(panel.getByRole("toolbar").first());
  // E2. typed: a draft on this device, not yet on the server; the book stays where it is
  await body.click();
  await page.keyboard.type("第一章講的是 Agent 的迴圈。");
  await visible(panel.getByText("尚未存到伺服器 · 草稿在這台裝置"));
  equal((await saved(note.id)).body, "", "nothing on the server before 完成");
  equal(new URL(page.url()).pathname, `/books/${book.id}`, "the book stays");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/panel-edit-editing.png` });
  // E3. 完成: saved, and read again with the new words
  await panel.getByRole("button", { name: "完成", exact: true }).click();
  await visible(panel.locator(".article-read").getByText("第一章講的是 Agent 的迴圈。"));
  await eventually(async () => (await saved(note.id)).body, "第一章講的是 Agent 的迴圈。", "saved on 完成");
  await visible(panel.getByRole("button", { name: "編輯", exact: true }));

  // E4. Ctrl/⌘ S saves without leaving the editor
  await panel.getByRole("button", { name: "編輯", exact: true }).click();
  await body.click();
  await page.keyboard.press("End");
  await page.keyboard.type("再補一句。");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+s" : "Control+s");
  await visible(panel.getByText("已存到伺服器"));
  await eventually(async () => (await saved(note.id)).body, "第一章講的是 Agent 的迴圈。再補一句。", "saved on Ctrl S");

  // E5. typed, then another article picked in the panel, or the panel closed: saved on the way out
  await page.keyboard.type("換篇前寫的。");
  await pick("正在讀的那篇");
  await visible(panel.getByText("左邊的內文。"));
  await eventually(async () => (await saved(note.id)).body, "第一章講的是 Agent 的迴圈。再補一句。換篇前寫的。", "saved when another is picked");
  await pick("讀書時的筆記");
  await panel.getByRole("button", { name: "編輯", exact: true }).click();
  await body.click();
  await page.keyboard.press("End");
  await page.keyboard.type("收起前寫的。");
  await panel.getByRole("button", { name: "收起面板" }).click();
  await gone(panel);
  await eventually(async () => (await saved(note.id)).body.endsWith("收起前寫的。"), true, "saved when the panel closes");

  // E6. a draft left on this device is offered in the panel: 接著編輯 goes on with it
  await page.evaluate(({ id, base }) => localStorage.setItem(`think.articleDraft.${id}`,
    JSON.stringify({ title: "留著草稿的筆記", body: "這台裝置上的草稿。", base, at: Date.now() })), { id: kept.id, base: kept.version });
  await page.goto(`${h.baseUrl}/read/${left.id}`);
  await visible(page.locator(".article-read").getByText("左邊的內文。"));
  await page.getByRole("button", { name: "在旁邊打開", exact: true }).click();
  await pick("留著草稿的筆記");
  await visible(panel.getByText("這篇有還沒存到伺服器的修改"));
  await panel.getByRole("button", { name: "接著編輯" }).click();
  await visible(body.getByText("這台裝置上的草稿。"));
  // E7. changed elsewhere meanwhile: 完成 overwrites nothing, and says so
  await h.api(`/api/articles/${kept.id}`, { method: "PATCH", body: JSON.stringify({ base: kept.version, body: "別處改的。" }) });
  await panel.getByRole("button", { name: "完成", exact: true }).click();
  await visible(panel.getByText("已在其他地方更新").first());
  equal((await saved(kept.id)).body, "別處改的。", "the newer copy is kept");
  // the article at the left was never in the editor
  equal(await page.locator(".reader-main .article-body-editing").count(), 0, "the left article is only read");

  // E8. an HTML article in the panel is only read: no 編輯
  await page.evaluate((id) => localStorage.removeItem(`think.articleDraft.${id}`), kept.id);
  await page.reload();
  await pick("網頁文章");
  await visible(panel.locator(".article-html"));
  equal(await panel.getByRole("button", { name: "編輯", exact: true }).count(), 0, "no 編輯 for an HTML article");
  void html;

  // E9. a long note (Paul's case, beside a book): 編輯 opens it at its end, and 完成 with the save status is whole at the
  // panel's top there, half way up and at the start, where a press reaches it
  await page.goto(`${h.baseUrl}/books/${book.id}`);
  await visible(page.locator(".page[data-page-number='1'] .textLayer span").first());
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "在旁邊打開", exact: true }).click();
  await pick("很長的筆記");
  await panel.getByRole("button", { name: "編輯", exact: true }).click();
  await visible(body.getByText("第 60 段"));
  const scroller = panel.locator(".panel-article-scroll");
  await eventually(() => scroller.evaluate((el) => el.scrollTop > 500), true, "編輯 opens the note at its end");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/panel-edit-long.png` });
  const done = panel.getByRole("button", { name: "完成", exact: true });
  const covered = () => done.evaluate((button) => {
    const at = button.getBoundingClientRect();
    const top = button.closest(".panel-article-scroll")!.getBoundingClientRect().top;
    const x = at.left + at.width / 2;
    const reached = [at.top + 2, at.bottom - 2].every((y) => button.contains(document.elementFromPoint(x, y)));
    return at.top >= top && reached ? "" : `完成 is ${Math.round(top - at.top)}px over the panel's edge`;
  });
  await eventually(covered, "", "完成 is whole at the note's end");
  for (const part of [0.5, 0]) {
    await scroller.evaluate((el, p) => { el.scrollTop = el.scrollHeight * p; }, part);
    await eventually(covered, "", `完成 is whole at ${part} of the note`);
  }
  await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await done.click();
  await visible(panel.getByRole("button", { name: "編輯", exact: true }));
}
