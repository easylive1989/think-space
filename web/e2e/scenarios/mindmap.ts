import type { Locator, Page } from "playwright-core";
import { mindNodesOf, mindOutline, mindTree } from "@think/shared";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, getElements, putElements, syncLight } from "../fixtures";
import { swipe } from "../touch";

/**
 * 心智圖 (docs/superpowers/specs/2026-11-26-board-types-design.md): made from 新增白板, built and changed with the
 * keyboard, the mouse and a finger, pasted into, mentioned from and to, searched, open in two tabs at once, and put on
 * a free board as a board card.
 */

type Drawn = { id: string; text: string; cls: string };
/** every node drawn: its id, its words as shown, its classes */
const drawn = (page: Page): Promise<Drawn[]> => page.locator(".mind-node").evaluateAll((els) => els.map((el) => ({
  id: (el as HTMLElement).dataset.id!,
  text: (el.querySelector(".mind-words") as HTMLElement | null)?.innerText ?? "",
  cls: el.className,
})));
const texts = async (page: Page) => (await drawn(page)).map((n) => n.text).sort();
/** the node drawn with these words (waits for it) */
async function nodeAt(page: Page, text: string): Promise<Locator> {
  const end = Date.now() + 10_000;
  for (;;) {
    const n = (await drawn(page)).find((d) => d.text === text);
    if (n) return page.locator(`.mind-node[data-id="${n.id}"]`);
    if (Date.now() > end) throw new Error(`no node 「${text}」 among ${JSON.stringify(await texts(page))}`);
    await page.waitForTimeout(100);
  }
}
const idOf = async (page: Page, text: string) => (await (await nodeAt(page, text)).getAttribute("data-id"))!;
const click = async (page: Page, text: string) => (await nodeAt(page, text)).click();
/** the words of the selected node(s) */
const selectedTexts = async (page: Page) => (await drawn(page)).filter((n) => n.cls.split(" ").includes("selected")).map((n) => n.text);
/** a node's editor has the keyboard */
const typing = (page: Page) => page.waitForFunction(() => !!document.activeElement?.closest(".mind-editor .tiptap"), null, { timeout: 10_000 });
const mapFocused = (page: Page) => page.waitForFunction(() => document.activeElement?.classList.contains("mind-viewport"), null, { timeout: 5000 });

/** a map as the server has it, as an indented list */
async function outline(h: Harness, spaceId: string): Promise<string> {
  const tree = mindTree(mindNodesOf(await getElements(h, spaceId)));
  return tree ? mindOutline(tree) : "";
}
const nodesOf = async (h: Harness, spaceId: string) => mindNodesOf(await getElements(h, spaceId));
const nodeData = async (h: Harness, spaceId: string, text: string) => (await nodesOf(h, spaceId)).find((n) => n.text === text)?.data;

async function openMap(page: Page, h: Harness, id: string) {
  await page.goto(`${h.baseUrl}/s/${id}`);
  await visible(page.locator(".mind-node.centre"));
}
async function newMap(h: Harness, name: string): Promise<string> {
  const res = await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name, kind: "mindmap" }) });
  if (res.status !== 201) throw new Error(`making a mind map: ${res.status}`);
  return (await res.json()).id;
}
/** the centre's id, and its children made through the API */
async function seed(h: Harness, spaceId: string, children: string[]): Promise<string[]> {
  const centre = (await nodesOf(h, spaceId)).find((n) => n.data.parent === null)!;
  const kids = children.map((text, i) => ({
    id: `seed${Math.random().toString(36).slice(2, 10)}`, kind: "node" as const, text,
    data: { type: "mind" as const, parent: centre.id, order: `a${i}` },
  }));
  await putElements(h, spaceId, kids);
  return [centre.id, ...kids.map((k) => k.id)];
}

/** a press on `from`, moved by the mouse to `to`, let go */
async function drag(page: Page, from: Locator, to: { x: number; y: number }) {
  const a = (await from.boundingBox())!;
  const start = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 8, start.y + 8, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 15 });
  await page.mouse.up();
}
const middle = async (loc: Locator) => { const b = (await loc.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
/** the colour a CSS colour value is drawn as */
const drawnColour = (page: Page, value: string) => page.evaluate((v) => {
  const el = document.createElement("span");
  el.style.color = v;
  document.body.append(el);
  const c = getComputedStyle(el).color;
  el.remove();
  return c;
}, value);

/** two fingers pinching apart (or together), through Chrome's touch input */
async function pinch(page: Page, at: { x: number; y: number }, from: number, to: number) {
  const cdp = await page.context().newCDPSession(page);
  const points = (d: number) => [{ x: at.x - d / 2, y: at.y, id: 1 }, { x: at.x + d / 2, y: at.y, id: 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(from) });
  for (let i = 1; i <= 10; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(from + ((to - from) * i) / 10) });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  await page.waitForTimeout(200);
}
const layerScale = (page: Page) => page.locator(".mind-layer").evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);

export async function run(h: Harness) {
  const page = await h.newPage({ loggedIn: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  // 1. 新增白板 with 心智圖 opens a map holding its centre alone (the board's name); the list shows the
  //    mind map's picture and says 心智圖
  await page.goto(`${h.baseUrl}/spaces`);
  await page.getByRole("button", { name: "新增白板", exact: true }).first().click();
  const made = page.getByRole("dialog", { name: "新增白板" });
  await made.locator(".kind-choice label", { hasText: "心智圖" }).click();
  await made.getByLabel("名稱").fill("讀書計畫");
  await made.getByRole("button", { name: "建立" }).click();
  await gone(made);
  const row = page.locator(".board-row", { hasText: "讀書計畫" });
  await visible(row.locator(".board-art"));
  equal(await row.locator(".board-type").innerText(), "心智圖", "the list says 心智圖");
  await row.locator(".board-link").click();
  await page.waitForURL(/\/s\/[^/]+$/);
  const M = new URL(page.url()).pathname.split("/").pop()!;
  await visible(page.locator(".mind-node.centre"));
  equal(await texts(page), ["讀書計畫"], "a new map holds its centre alone");
  equal(await page.locator(".excalidraw").count(), 0, "no Excalidraw on a mind map");

  // 2. the keyboard builds it: Tab a child, Enter a sibling, Shift+Enter a second line; kept in order after a reload
  await openMap(page, h, M);
  await page.locator(".mind-node.centre").click();
  await page.keyboard.press("Tab");
  await typing(page);
  await page.keyboard.type("第一章");
  await page.keyboard.press("Enter");
  await mapFocused(page);
  await page.keyboard.press("Enter");
  await typing(page);
  await page.keyboard.type("第二章");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("下半");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await typing(page);
  await page.keyboard.type("小節 A");
  await page.keyboard.press("Enter");
  const built = "- 讀書計畫\n  - 第一章\n  - 第二章\n    下半\n    - 小節 A\n";
  await eventually(() => outline(h, M), built, "the map built with the keyboard, saved");
  await visible(syncLight(page, "saved"));
  await page.reload();
  await visible(page.locator(".mind-node.centre"));
  equal(await texts(page), ["小節 A", "第一章", "第二章\n下半", "讀書計畫"], "the same nodes after a reload");

  // 3. F2 edits; Delete takes a branch with what is under it; ⌘Z brings it back, ⌘⇧Z takes it again; a reload keeps
  //    the last of it
  await click(page, "第一章");
  await page.keyboard.press("F2");
  await typing(page);
  await page.keyboard.type("（重點）");
  await page.keyboard.press("Enter");
  await click(page, "第二章\n下半");
  await page.keyboard.press("Delete");
  await eventually(() => texts(page), ["第一章（重點）", "讀書計畫"], "the branch deleted with its child");
  await page.keyboard.press("ControlOrMeta+Z");
  await eventually(() => texts(page), ["小節 A", "第一章（重點）", "第二章\n下半", "讀書計畫"], "復原 brings the branch back");
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await eventually(() => texts(page), ["第一章（重點）", "讀書計畫"], "重做 deletes it again");
  await page.keyboard.press("ControlOrMeta+Z");
  const edited = "- 讀書計畫\n  - 第一章（重點）\n  - 第二章\n    下半\n    - 小節 A\n";
  await eventually(() => outline(h, M), edited, "the last state saved");
  await page.reload();
  await visible(page.locator(".mind-node.centre"));
  equal(await texts(page), ["小節 A", "第一章（重點）", "第二章\n下半", "讀書計畫"], "the last state after a reload");

  // 4. the arrows move the selection as the map is drawn; Space folds a branch and shows how many it hides, kept
  //    after a reload; the count unfolds it
  await page.locator(".mind-node.centre").click();
  await page.keyboard.press("ArrowRight");
  equal(await selectedTexts(page), ["第一章（重點）"], "→ from the centre: the branch on the right");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  equal(await selectedTexts(page), ["第二章\n下半"], "← ← : back past the centre to the branch on the left");
  await page.keyboard.press("ArrowLeft");
  equal(await selectedTexts(page), ["小節 A"], "← : its child");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press(" ");
  const second = await nodeAt(page, "第二章\n下半");
  equal(await second.locator(".mind-badge").innerText(), "1", "the folded branch says it hides one node");
  equal(await texts(page), ["第一章（重點）", "第二章\n下半", "讀書計畫"], "its child is not drawn");
  await eventually(async () => (await nodeData(h, M, "第二章\n下半"))?.folded, true, "folded, saved");
  await page.reload();
  await visible(page.locator(".mind-badge"));
  equal(await (await nodeAt(page, "第二章\n下半")).locator(".mind-badge").innerText(), "1", "still folded after a reload");
  await page.locator(".mind-badge").click();
  await visible(await nodeAt(page, "小節 A"));
  await eventually(async () => (await nodeData(h, M, "第二章\n下半"))?.folded, undefined, "unfolded, saved");

  // 5. 往右 puts every main branch on the right of the centre, kept; 左右 shares them out again
  const tools = page.getByRole("toolbar", { name: "心智圖的工具" });
  const rightOfCentre = async () => {
    const c = (await page.locator(".mind-node.centre").boundingBox())!;
    const mains = await page.locator(".mind-node.main").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left));
    return mains.map((x) => x > c.x + c.width);
  };
  equal(await rightOfCentre(), [true, false], "左右: one branch on each side");
  await tools.getByRole("button", { name: "往右" }).click();
  await eventually(rightOfCentre, [true, true], "往右: both on the right");
  await eventually(async () => (await nodesOf(h, M)).find((n) => n.data.parent === null)?.data.layout, "right", "往右 saved");
  await page.reload();
  await visible(page.locator(".mind-node.centre"));
  equal(await tools.getByRole("button", { name: "往右" }).getAttribute("aria-pressed"), "true", "往右 after a reload");
  equal(await rightOfCentre(), [true, true], "both on the right after a reload");
  await tools.getByRole("button", { name: "左右" }).click();
  await eventually(rightOfCentre, [true, false], "左右 again");

  // 6. main branches take colours in turn; one main branch given a colour of its own draws it and its lines in it
  await click(page, "第一章（重點）");
  await page.keyboard.press("Tab");
  await typing(page);
  await page.keyboard.type("習慣迴路");
  await page.keyboard.press("Enter");
  const border = (loc: Locator) => loc.evaluate((el) => getComputedStyle(el).borderTopColor);
  const stroke = (id: string) => page.locator(`.mind-edges path[data-to="${id}"]`).evaluate((el) => getComputedStyle(el).stroke);
  const first = await nodeAt(page, "第一章（重點）");
  const firstId = await idOf(page, "第一章（重點）");
  const loopId = await idOf(page, "習慣迴路");
  const secondId = await idOf(page, "第二章\n下半");
  if (await border(first) === await border(await nodeAt(page, "第二章\n下半"))) throw new Error("the main branches share a colour");
  equal(await stroke(firstId), await border(first), "a main branch's line is its colour");
  await click(page, "第一章（重點）");
  await tools.getByRole("button", { name: "主分支的顏色" }).click();
  await page.getByRole("menuitem", { name: "紫" }).click();
  const purple = await drawnColour(page, "var(--folder-purple)");
  await eventually(() => border(first), purple, "the branch drawn purple");
  equal(await stroke(firstId), purple, "its line purple");
  equal(await stroke(loopId), purple, "the lines under it purple");
  if (await stroke(secondId) === purple) throw new Error("the other branch turned purple too");
  await eventually(async () => (await nodeData(h, M, "第一章（重點）"))?.color, "purple", "the colour saved");

  // 7. a branch dragged onto a node goes under it; dragged to the top of a sibling, before it
  await drag(page, await nodeAt(page, "小節 A"), await middle(first));
  await eventually(() => outline(h, M), "- 讀書計畫\n  - 第一章（重點）\n    - 習慣迴路\n    - 小節 A\n  - 第二章\n    下半\n", "dropped under 第一章");
  await click(page, "小節 A");
  await page.keyboard.press("Enter");
  await typing(page);
  await page.keyboard.type("甲");
  await page.keyboard.press("Enter");
  const loop = (await (await nodeAt(page, "習慣迴路")).boundingBox())!;
  await drag(page, await nodeAt(page, "甲"), { x: loop.x + loop.width / 2, y: loop.y + loop.height * 0.12 });
  await eventually(() => outline(h, M),
    "- 讀書計畫\n  - 第一章（重點）\n    - 甲\n    - 習慣迴路\n    - 小節 A\n  - 第二章\n    下半\n", "dropped before 習慣迴路");

  // 8. an indented list and a Markdown list paste as branches; a branch copied pastes under another node
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: h.baseUrl });
  const setClipboard = (text: string) => page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await click(page, "第二章\n下半");
  await setClipboard("延伸閱讀\n\t原子習慣\n\t\t四個法則\n\t複利");
  await page.keyboard.press("ControlOrMeta+V");
  await visible(await nodeAt(page, "四個法則"));
  equal(await selectedTexts(page), ["延伸閱讀"], "the pasted branch selected");
  await page.locator(".mind-node.centre").click();
  await setClipboard("- 問題\n  - 為什麼\n- 行動");
  await page.keyboard.press("ControlOrMeta+V");
  await visible(await nodeAt(page, "為什麼"));
  await click(page, "延伸閱讀");
  await page.keyboard.press("ControlOrMeta+C");
  await eventually(() => page.evaluate(() => navigator.clipboard.readText()), "- 延伸閱讀\n  - 原子習慣\n    - 四個法則\n  - 複利\n", "a branch copied as a list");
  await click(page, "行動");
  await page.keyboard.press("ControlOrMeta+V");
  const pasted = [
    "- 讀書計畫", "  - 第一章（重點）", "    - 甲", "    - 習慣迴路", "    - 小節 A",
    "  - 第二章", "    下半", "    - 延伸閱讀", "      - 原子習慣", "        - 四個法則", "      - 複利",
    "  - 問題", "    - 為什麼", "  - 行動", "    - 延伸閱讀", "      - 原子習慣", "        - 四個法則", "      - 複利", "",
  ].join("\n");
  await eventually(() => outline(h, M), pasted, "pasted lists and the copied branch, saved");

  // 9. [[ in a node mentions an article; its link opens the article, whose 被提到 lists the node and leads back to it
  const article = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "原子習慣讀書筆記", body: "一點點的改變" }) })).json()).id as string;
  await click(page, "為什麼");
  await page.keyboard.press("F2");
  await typing(page);
  await page.keyboard.type(" 見 [[原子習慣讀");
  await visible(page.locator(".mention-menu-item", { hasText: "原子習慣讀書筆記" }));
  await page.keyboard.press("Enter");
  await gone(page.locator(".mention-menu"));
  await page.keyboard.press("Enter");
  const why = await idOf(page, "為什麼 見 原子習慣讀書筆記");
  await eventually(async () => (await getElements(h, M)).find((e) => e.id === why)?.text, `為什麼 見 [[${article}|原子習慣讀書筆記]]`, "the mention saved");
  await (await nodeAt(page, "為什麼 見 原子習慣讀書筆記")).locator("a.mention").click();
  await page.waitForURL(`${h.baseUrl}/read/${article}`);
  await page.getByRole("button", { name: "被 1 個地方提到" }).click();
  await page.locator(".side-links").getByRole("button", { name: "為什麼 見 原子習慣讀書筆記" }).click();
  await page.waitForURL(`${h.baseUrl}/s/${M}`);
  await eventually(() => selectedTexts(page), ["為什麼 見 原子習慣讀書筆記"], "back on the map, the node selected");

  // 10. search finds a node's words; its result opens the map with that node selected, the folds above it opened
  await click(page, "第二章\n下半");
  await page.keyboard.press(" ");
  await eventually(async () => (await nodeData(h, M, "第二章\n下半"))?.folded, true, "第二章 folded");
  await page.goto(`${h.baseUrl}/search?q=${encodeURIComponent("四個法則")}`);
  const hit = page.locator(".hit", { hasText: "四個法則" }).first();
  await visible(hit);
  await hit.locator(".hit-head a").click();
  await page.waitForURL(`${h.baseUrl}/s/${M}`);
  await eventually(() => selectedTexts(page), ["四個法則"], "the found node selected");
  const fourth = (await drawn(page)).filter((n) => n.text === "四個法則");
  equal(fourth.length >= 1, true, "the node drawn though its branch is folded");
  equal((await nodeData(h, M, "第二章\n下半"))?.folded, true, "the branch stays folded on the server");

  // 11. two tabs: a node added in one shows in the other without a reload; both typing in one node, the later save
  //     gives way to the first, with a notice
  const T = await newMap(h, "兩個分頁");
  const [, a1] = await seed(h, T, ["共同的節點"]);
  const left = await h.newPage({ loggedIn: true });
  const rightTab = await left.context().newPage();
  await openMap(left, h, T);
  await openMap(rightTab, h, T);
  await left.locator(".mind-node.centre").click();
  await left.keyboard.press("Tab");
  await typing(left);
  await left.keyboard.type("左邊加的");
  await left.keyboard.press("Enter");
  await eventually(async () => (await texts(rightTab)).includes("左邊加的"), true, "the other tab shows the new node", 25_000);
  await click(rightTab, "共同的節點");
  await rightTab.keyboard.press("F2");
  await typing(rightTab);
  await click(left, "共同的節點");
  await left.keyboard.press("F2");
  await typing(left);
  await left.keyboard.type("，左邊改的");
  await left.keyboard.press("Enter");
  await eventually(async () => (await getElements(h, T)).find((e) => e.id === a1)?.text, "共同的節點，左邊改的", "the first edit saved");
  await rightTab.keyboard.type("，右邊改的");
  // still typing as its words go out (every 0.4s) and lose to the first edit: it ends, and then gives way
  await rightTab.waitForTimeout(2500);
  await rightTab.keyboard.press("Enter");
  await visible(rightTab.getByRole("status").filter({ hasText: "有 1 個節點在別的地方改過，已換成最新的內容" }));
  await eventually(async () => (await texts(rightTab)).includes("共同的節點，左邊改的"), true, "the later tab shows the first edit");
  equal((await getElements(h, T)).find((e) => e.id === a1)?.text, "共同的節點，左邊改的", "the later edit did not overwrite it");
  await left.context().close();

  // 12. a phone: one finger moves the map, two zoom; a tapped node gets ＋子節點, ＋同層, 編輯 and 刪除
  const P = await newMap(h, "手機的圖");
  await seed(h, P, ["手機甲", "手機乙"]);
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await openMap(phone, h, P);
  const vp = phone.locator(".mind-viewport");
  const before = await vp.evaluate((el) => [el.scrollLeft, el.scrollTop]);
  await swipe(phone, { x: 200, y: 600 }, { x: 120, y: 450 });
  const after = await vp.evaluate((el) => [el.scrollLeft, el.scrollTop]);
  if (after[0] === before[0] && after[1] === before[1]) throw new Error("a swipe did not move the map");
  const scale = await layerScale(phone);
  await pinch(phone, { x: 187, y: 400 }, 80, 240);
  if (!((await layerScale(phone)) > scale * 1.5)) throw new Error("a pinch did not zoom in");
  await (await nodeAt(phone, "手機甲")).tap();
  const bar = phone.getByRole("toolbar", { name: "節點" });
  await bar.getByRole("button", { name: "＋子節點" }).tap();
  await typing(phone);
  await phone.keyboard.type("手機的子節點");
  await phone.keyboard.press("Enter");
  await bar.getByRole("button", { name: "＋同層" }).tap();
  await typing(phone);
  await phone.keyboard.type("手機的同層");
  await phone.keyboard.press("Enter");
  await (await nodeAt(phone, "手機乙")).tap();
  await bar.getByRole("button", { name: "編輯" }).tap();
  await typing(phone);
  await phone.keyboard.type("（改）");
  await phone.keyboard.press("Enter");
  await (await nodeAt(phone, "手機甲")).tap();
  await eventually(() => outline(h, P),
    "- 手機的圖\n  - 手機甲\n    - 手機的子節點\n    - 手機的同層\n  - 手機乙（改）\n", "added and edited on a phone");
  await (await nodeAt(phone, "手機的同層")).tap();
  await bar.getByRole("button", { name: "刪除" }).tap();
  await eventually(() => outline(h, P), "- 手機的圖\n  - 手機甲\n    - 手機的子節點\n  - 手機乙（改）\n", "deleted on a phone");
  await phone.context().close();

  // 13. search's 加到這個白板 puts the map on a free board as a board card that says 心智圖 and opens it
  const F = await createSpace(h, "自由的白板");
  await putElements(h, F, [card("sticky", "原本的卡", { x: 0, y: 0 })]);
  await page.goto(`${h.baseUrl}/s/${F}`);
  await visible(page.locator(".card", { hasText: "原本的卡" }));
  await page.locator(".canvas-nav").getByRole("button", { name: "搜尋" }).click();
  await page.getByRole("searchbox", { name: "搜尋", exact: true }).fill("讀書計畫");
  const dialog = page.getByRole("dialog", { name: "搜尋" });
  const spaceHit = dialog.locator(".space-hits li", { hasText: "讀書計畫" });
  await visible(spaceHit.getByText("心智圖"));
  await spaceHit.getByRole("button", { name: "加到這個白板" }).click();
  await gone(dialog);
  const boardCard = page.locator(".board-card");
  await visible(boardCard.locator(".board-kind", { hasText: "心智圖" }));
  await eventually(async () => (await getElements(h, F)).filter((e) => e.kind === "board").map((e) => e.text), [`[[${M}|]]`], "the board card saved");
  await boardCard.getByRole("button", { name: "打開白板「讀書計畫」" }).click();
  await page.waitForURL(`${h.baseUrl}/s/${M}`);
  await visible(page.locator(".mind-node.centre", { hasText: "讀書計畫" }));

  // 14. 左右 shares main branches out by how tall they are: one big branch alone on the right, two small ones on the left
  const B = await newMap(h, "大小不一");
  const [, big] = await seed(h, B, ["大分支", "小分支一", "小分支二"]);
  await putElements(h, B, ["一", "二", "三", "四", "五", "六"].map((text, i) => ({
    id: `seedbig${i}`, kind: "node" as const, text, data: { type: "mind" as const, parent: big!, order: `a${i}` },
  })));
  await openMap(page, h, B);
  await visible(await nodeAt(page, "六"));
  const centreBox = (await page.locator(".mind-node.centre").boundingBox())!;
  const onRight = async (text: string) => (await (await nodeAt(page, text)).boundingBox())!.x > centreBox.x + centreBox.width;
  equal([await onRight("大分支"), await onRight("小分支一"), await onRight("小分支二")], [true, false, false], "the big branch alone on the right");
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/mindmap-balanced-sides.png` });

  // 15. 放射 spreads main branches all around the centre, nothing on top of anything, kept after a reload; a child added
  //     there finds a free place; the arrows still move; 左右 brings both sides back
  const R = await newMap(h, "放射的地圖");
  const mains = ["甲", "乙", "丙", "丁", "戊", "己"];
  const [, ...mainIds] = await seed(h, R, mains);
  await putElements(h, R, mainIds.flatMap((parent, i) => [1, 2, 3].map((k) => ({
    id: `seedr${i}${k}`, kind: "node" as const, text: `${mains[i]}${k}`, data: { type: "mind" as const, parent: parent!, order: `a${k}` },
  }))));
  await openMap(page, h, R);
  await visible(await nodeAt(page, "己3"));
  const rtools = page.getByRole("toolbar", { name: "心智圖的工具" });
  const boxes = () => page.locator(".mind-node").evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect();
    return { text: (el.querySelector(".mind-words") as HTMLElement | null)?.innerText ?? "", x: r.left, y: r.top, w: r.width, h: r.height, main: el.classList.contains("main") };
  }));
  const overlaps = async () => {
    const all = await boxes();
    const out: string[] = [];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const p = all[i]!, q = all[j]!;
      if (p.x + p.w > q.x + 1 && q.x + q.w > p.x + 1 && p.y + p.h > q.y + 1 && q.y + q.h > p.y + 1) out.push(`${p.text}/${q.text}`);
    }
    return out;
  };
  /** where the main branches are around the centre: any above it, below it, left of it, right of it */
  const around = async () => {
    const c = (await page.locator(".mind-node.centre").boundingBox())!;
    const m = (await boxes()).filter((b) => b.main);
    return [m.some((b) => b.y + b.h < c.y), m.some((b) => b.y > c.y + c.height), m.some((b) => b.x + b.w < c.x), m.some((b) => b.x > c.x + c.width)];
  };
  await rtools.getByRole("button", { name: "放射" }).click();
  await eventually(around, [true, true, true, true], "放射: main branches above, below, left and right of the centre");
  equal(await overlaps(), [], "放射: no node on top of another");
  await eventually(async () => (await nodesOf(h, R)).find((n) => n.data.parent === null)?.data.layout, "radial", "放射 saved");
  if (process.env.E2E_SHOTS) {
    await rtools.getByRole("button", { name: "顯示全部" }).click();
    await page.screenshot({ path: `${process.env.E2E_SHOTS}/mindmap-radial.png` });
  }
  await page.reload();
  await visible(await nodeAt(page, "己3"));
  equal(await rtools.getByRole("button", { name: "放射" }).getAttribute("aria-pressed"), "true", "放射 after a reload");
  equal(await around(), [true, true, true, true], "still all around after a reload");
  await click(page, "丙");
  await page.keyboard.press("Tab");
  await typing(page);
  await page.keyboard.type("丙的新點子");
  await page.keyboard.press("Enter");
  await mapFocused(page);
  await visible(await nodeAt(page, "丙的新點子"));
  await eventually(overlaps, [], "the new node finds a free place");
  await click(page, "放射的地圖");
  await mapFocused(page);
  await page.keyboard.press("ArrowRight");
  await eventually(async () => mains.includes((await selectedTexts(page))[0] ?? ""), true, "an arrow goes from the centre to a main branch");
  await rtools.getByRole("button", { name: "左右" }).click();
  await eventually(async () => (await nodesOf(h, R)).find((n) => n.data.parent === null)?.data.layout, undefined, "左右 saved");
  await eventually(async () => (await around()).slice(2), [true, true], "左右: branches on both sides again");
  equal(await overlaps(), [], "左右: no node on top of another");

  equal(errors, [], "no errors on the page");
}

