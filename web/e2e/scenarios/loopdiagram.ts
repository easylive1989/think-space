import type { Locator, Page } from "playwright-core";
import { buildLoopLink, buildLoopNode, loopDiagramOf, loopItemsOf, orderBetween, type LoopItem } from "@think/shared";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { getElements, putElements, syncLight } from "../fixtures";

/**
 * 系統循環圖 (docs/superpowers/specs/2026-11-26-loop-diagram-design.md): made from 新增白板 and empty, its variables
 * typed and linked with Tab, ＋ and 連到…, its links made − and delayed and turned round, its loops found, listed, lit,
 * named and their marks hidden, laid out in rings, deleted and brought back, copied and pasted as Mermaid, mentioned
 * from, searched, open in two tabs at once, and used on a phone.
 */

type Drawn = { id: string; text: string; cls: string };
/** every variable drawn: its id, its words as shown, its classes */
const drawn = (page: Page): Promise<Drawn[]> => page.locator(".loop-var").evaluateAll((els) => els.map((el) => ({
  id: (el as HTMLElement).dataset.node!,
  text: ((el.querySelector(".loop-words") as HTMLElement | null)?.innerText ?? "").replace(/​/g, ""),
  cls: el.className,
})));
const texts = async (page: Page) => (await drawn(page)).map((n) => n.text).sort();
/** the variable drawn with these words (waits for it) */
async function varAt(page: Page, text: string): Promise<Locator> {
  const end = Date.now() + 10_000;
  for (;;) {
    const n = (await drawn(page)).find((d) => d.text === text);
    if (n) return page.locator(`.loop-var[data-node="${n.id}"]`);
    if (Date.now() > end) throw new Error(`no variable 「${text}」 among ${JSON.stringify(await texts(page))}`);
    await page.waitForTimeout(100);
  }
}
/** a variable pressed by its words (its ＋ is at its bottom edge, so not on it) */
const click = async (page: Page, text: string, modifiers?: ("Shift")[]) =>
  (await varAt(page, text)).locator(".loop-words").click({ modifiers });
const selectedTexts = async (page: Page) => (await drawn(page)).filter((n) => n.cls.split(" ").includes("selected")).map((n) => n.text);
/** a variable's editor has the keyboard */
const typing = (page: Page) => page.waitForFunction(() => !!document.activeElement?.closest(".loop-editor .tiptap"), null, { timeout: 10_000 });
const diagramFocused = (page: Page) => page.waitForFunction(() => document.activeElement?.classList.contains("loop-viewport"), null, { timeout: 5000 });
const sorted = (xs: string[]) => [...xs].sort();
const list = (page: Page) => page.getByRole("dialog", { name: "迴路" });
const mark = (page: Page, label: string) => page.locator(`.loop-mark[data-label="${label}"]`);
const tools = (page: Page) => page.getByRole("toolbar", { name: "系統循環圖的工具" });

const diagramOf = async (h: Harness, spaceId: string) => loopDiagramOf(loopItemsOf(await getElements(h, spaceId)) as LoopItem[]);
/** the diagram as the server has it: each link as 「from +→ to」, 延遲 after */
async function linksOf(h: Harness, spaceId: string): Promise<string[]> {
  const d = await diagramOf(h, spaceId);
  const name = (id: string) => (d.byId.get(id)?.text ?? "?").replace(/​/g, "");
  return d.links.map((l) => `${name(l.data.from)} ${l.data.sign}→ ${name(l.data.to)}${l.data.delay ? " 延遲" : ""}`).sort();
}
const linkId = async (h: Harness, spaceId: string, from: string, to: string) => {
  const d = await diagramOf(h, spaceId);
  const name = (id: string) => d.byId.get(id)?.text.replace(/​/g, "");
  return d.links.find((l) => name(l.data.from) === from && name(l.data.to) === to)?.id;
};
/** a point on a link's line (where a press selects it): its middle */
const linePoint = (page: Page, id: string) =>
  page.locator(`.loop-links g[data-link="${id}"] .loop-line`).evaluate((el) => {
    const path = el as SVGPathElement;
    const p = path.getPointAtLength(path.getTotalLength() / 2);
    const m = path.getScreenCTM()!;
    return { x: p.x * m.a + p.y * m.c + m.e, y: p.x * m.b + p.y * m.d + m.f };
  });
async function clickLink(page: Page, id: string) {
  const at = await linePoint(page, id);
  await page.mouse.click(at.x, at.y);
  await eventually(() => page.locator(".loop-links g.selected").getAttribute("data-link"), id, "the link selected");
}

async function openDiagram(page: Page, h: Harness, id: string) {
  await page.goto(`${h.baseUrl}/s/${id}`);
  await visible(page.locator('.loop-layer:not([style*="visibility"]) .loop-var'));
}
async function newDiagram(h: Harness, name: string): Promise<string> {
  const res = await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name, kind: "loops" }) });
  if (res.status !== 201) throw new Error(`making a loop diagram: ${res.status}`);
  return (await res.json()).id;
}
let lastOrder: string | null = null;
const order = () => (lastOrder = orderBetween(lastOrder, null));
/** variables made through the API, each linked + to the next: their ids */
async function seedChain(h: Harness, spaceId: string, words: string[]): Promise<string[]> {
  const nodes = words.map((text) => buildLoopNode({ id: `seed${Math.random().toString(36).slice(2, 10)}`, text, order: order() }));
  const links = nodes.slice(1).map((n, i) => buildLoopLink({ from: nodes[i]!.id, to: n.id, order: order() }));
  await putElements(h, spaceId, [...nodes, ...links]);
  return nodes.map((n) => n.id);
}
/** boxes that overlap, among every variable drawn */
const overlaps = (page: Page) => page.locator(".loop-var").evaluateAll((els) => {
  const r = els.map((el) => el.getBoundingClientRect());
  const out: string[] = [];
  for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
    const a = r[i]!, b = r[j]!;
    if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) out.push(`${i}/${j}`);
  }
  return out;
});
/** a new variable from the one selected, typed, Enter */
async function next(page: Page, from: string, words: string) {
  await click(page, from);
  await page.keyboard.press("Tab");
  await typing(page);
  await page.keyboard.type(words);
  await page.keyboard.press("Enter");
  await diagramFocused(page);
}
/** the variable selected linked to another with 連到… */
async function connect(page: Page, from: string, to: string) {
  await click(page, from);
  await tools(page).getByRole("button", { name: "連到…" }).click();
  await visible(page.getByRole("status").filter({ hasText: "點要連到的變數" }));
  await click(page, to);
  await gone(page.getByRole("status").filter({ hasText: "點要連到的變數" }));
}

export async function run(h: Harness) {
  const page = await h.newPage({ loggedIn: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const asked: string[] = [];
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));

  // 1. 新增白板 with 系統循環圖: the list says 系統循環圖; it opens empty with 新增變數, and no Excalidraw nor mind
  //    map code
  await page.goto(`${h.baseUrl}/spaces`);
  await page.getByRole("button", { name: "新增白板", exact: true }).first().click();
  const made = page.getByRole("dialog", { name: "新增白板" });
  await made.locator(".kind-choice label", { hasText: "系統循環圖" }).click();
  await made.getByLabel("名稱").fill("讀書的迴路");
  await made.getByRole("button", { name: "建立" }).click();
  await gone(made);
  const row = page.locator(".board-row", { hasText: "讀書的迴路" });
  await visible(row.locator(".board-art"));
  equal(await row.locator(".board-type").innerText(), "系統循環圖", "the list says 系統循環圖");
  asked.length = 0;
  await row.locator(".board-link").click();
  await page.waitForURL(/\/s\/[^/]+$/);
  const L = new URL(page.url()).pathname.split("/").pop()!;
  const empty = page.locator(".loop-empty");
  await visible(empty.getByText("這張系統循環圖是空的"));
  await visible(empty.getByText("也可以貼上一行一個變數，或 Mermaid 的 flowchart（線上寫 + 或 −）"));
  equal(await page.locator(".excalidraw, .mind-node, .flow-node, .class-node").count(), 0, "no other kind of board drawn");
  equal(asked.filter((p) => /\/(CanvasPage|MindMapPage)-[\w-]+\.js$|excalidraw/i.test(p)), [], "no other board's code downloaded");

  // 2. 新增變數 typed; Tab in the words goes on to the next variable, linked ＋; the last linked back to the first with
  //    連到…: R1 found, listed with the variables it passes; all kept after a reload
  await page.goto(`${h.baseUrl}/s/${L}`);
  await page.locator(".loop-empty").getByRole("button", { name: "新增變數" }).click();
  await typing(page);
  await page.keyboard.type("閱讀量");
  await page.keyboard.press("Tab");
  await typing(page);
  await page.keyboard.type("想法");
  await page.keyboard.press("Tab");
  await typing(page);
  await page.keyboard.type("寫作");
  await page.keyboard.press("Enter");
  await diagramFocused(page);
  await connect(page, "寫作", "閱讀量");
  const ring = ["寫作 +→ 閱讀量", "想法 +→ 寫作", "閱讀量 +→ 想法"];
  await eventually(() => linksOf(h, L), sorted(ring), "the ring built with the keyboard and 連到…, saved");
  await visible(mark(page, "R1"));
  await tools(page).getByRole("button", { name: /^迴路/ }).click();
  const first = list(page).locator(".loop-row").first();
  await visible(first);
  equal(await first.locator(".loop-badge").innerText(), "R1", "R1 listed");
  equal(await first.locator(".loop-row-kind").innerText(), "增強", "a reinforcing loop");
  equal(await first.locator(".loop-row-path").innerText(), "閱讀量 → 想法 → 寫作 → 閱讀量", "the variables it passes");
  await visible(syncLight(page, "saved"));
  await page.reload();
  await visible(page.locator('.loop-layer:not([style*="visibility"]) .loop-var'));
  equal(await texts(page), ["寫作", "想法", "閱讀量"], "the same variables after a reload");
  await visible(mark(page, "R1"));

  // 3. a link selected: − makes the loop balancing (B1), drawn on the line; D delays it, two short strokes; 反轉 turns
  //    it round and the loop is gone; turned back and made + again, R1 again
  const wr = (await linkId(h, L, "寫作", "閱讀量"))!;
  await clickLink(page, wr);
  await page.keyboard.press("-");
  await visible(mark(page, "B1"));
  equal(await mark(page, "R1").count(), 0, "no R1 any more");
  equal(await page.locator(`.loop-links g[data-link="${wr}"] .loop-sign`).textContent(), "−", "− on the line");
  await page.keyboard.press("d");
  await visible(page.locator(`.loop-links g[data-link="${wr}"] .loop-delay`));
  await eventually(async () => (await linksOf(h, L)).includes("寫作 -→ 閱讀量 延遲"), true, "− and 延遲 saved");
  await tools(page).getByRole("button", { name: "反轉" }).click();
  await eventually(async () => (await linksOf(h, L)).includes("閱讀量 -→ 寫作 延遲"), true, "the link turned round");
  await gone(page.locator(".loop-mark"));
  await tools(page).getByRole("button", { name: "反轉" }).click();
  await tools(page).getByRole("group", { name: "正負" }).getByRole("button", { name: "＋" }).click();
  await visible(mark(page, "R1"));
  await eventually(async () => (await linksOf(h, L)).includes("寫作 +→ 閱讀量 延遲"), true, "turned back, + again");

  // 4. a second loop through 想法 (想法 → 壓力 −→ 休息 → 想法): both listed, each round its own ring, no variable on
  //    another; a row pressed lights its loop alone, pressed again puts it out
  await next(page, "想法", "壓力");
  await next(page, "壓力", "休息");
  await connect(page, "休息", "想法");
  await eventually(async () => {
    const saved = await linksOf(h, L);
    return ["休息 +→ 想法", "壓力 +→ 休息", "想法 +→ 壓力"].every((l) => saved.includes(l));
  }, true, "the second loop saved");
  await clickLink(page, (await linkId(h, L, "壓力", "休息"))!);
  await page.keyboard.press("-");
  await visible(mark(page, "B1"));
  await visible(mark(page, "R1"));
  await tools(page).getByRole("button", { name: /^迴路/ }).click();
  const rows = list(page).locator(".loop-row");
  await eventually(() => rows.count(), 2, "two loops listed");
  equal(await rows.nth(1).locator(".loop-row-path").innerText(), "想法 → 壓力 → 休息 → 想法", "B1 passes 想法, 壓力 and 休息");
  equal(await overlaps(page), [], "no variable on another");
  await rows.nth(1).locator(".loop-row-main").click();
  await eventually(async () => (await mark(page, "R1").getAttribute("class"))?.includes("dim"), true, "R1 faded");
  equal((await mark(page, "B1").getAttribute("class"))?.includes("lit"), true, "B1 lit");
  equal((await drawn(page)).filter((n) => n.cls.split(" ").includes("dim")).map((n) => n.text).sort(), ["寫作", "閱讀量"], "the variables off B1 faded");
  await rows.nth(1).locator(".loop-row-main").click();
  await eventually(async () => (await mark(page, "R1").getAttribute("class"))?.includes("dim"), false, "put out again");
  // a click on a mark in the diagram lights its loop too, and a second click puts it out
  await mark(page, "B1").click();
  await eventually(async () => (await mark(page, "B1").getAttribute("class"))?.includes("lit"), true, "B1 lit from its mark");
  await mark(page, "B1").click();
  await eventually(async () => (await mark(page, "R1").getAttribute("class"))?.includes("dim"), false, "put out from its mark");

  // 5. R1 named 成長引擎: the name by its mark, kept after a reload; its mark hidden, the loop still listed
  await rows.nth(0).getByRole("button", { name: "命名" }).click();
  const naming = list(page).getByRole("textbox", { name: "R1 的名稱" });
  await naming.fill("成長引擎");
  await naming.press("Enter");
  await visible(mark(page, "R1").locator(".loop-mark-name", { hasText: "成長引擎" }));
  await visible(rows.nth(0).locator(".loop-row-name", { hasText: "成長引擎" }));
  await visible(syncLight(page, "saved"));
  await page.reload();
  await visible(page.locator('.loop-layer:not([style*="visibility"]) .loop-var'));
  await visible(mark(page, "R1").locator(".loop-mark-name", { hasText: "成長引擎" }));
  await tools(page).getByRole("button", { name: /^迴路/ }).click();
  // Esc while renaming keeps the name it had (the input's blur as it goes saves nothing)
  await rows.nth(0).getByRole("button", { name: "改名" }).click();
  await list(page).getByRole("textbox", { name: "R1 的名稱" }).fill("不要的名字");
  await page.keyboard.press("Escape");
  await visible(rows.nth(0).locator(".loop-row-name", { hasText: "成長引擎" }));
  await page.waitForTimeout(1500);
  equal(Object.values((await diagramOf(h, L)).chart?.data.loops ?? {}).map((n) => n.name), ["成長引擎"], "Esc saved no name");
  await rows.nth(0).getByRole("button", { name: "藏起標記" }).click();
  await gone(mark(page, "R1"));
  await visible(rows.nth(0).getByRole("button", { name: "顯示標記" }));
  equal(await rows.count(), 2, "the hidden loop still listed");
  await rows.nth(0).getByRole("button", { name: "顯示標記" }).click();
  await visible(mark(page, "R1"));
  await list(page).getByRole("button", { name: "關閉" }).click();
  await gone(list(page));

  // 6. a variable deleted with its links, its loop gone with it; 復原, 重做, 復原
  const full = await linksOf(h, L);
  await click(page, "寫作");
  await page.keyboard.press("Delete");
  await eventually(async () => (await linksOf(h, L)).some((l) => l.includes("寫作")), false, "寫作 deleted with its links");
  await gone(mark(page, "R1"));
  await page.keyboard.press("ControlOrMeta+Z");
  await visible(mark(page, "R1"));
  equal((await texts(page)).includes("寫作"), true, "復原 brings it back");
  await page.keyboard.press("ControlOrMeta+Shift+Z");
  await eventually(async () => (await texts(page)).includes("寫作"), false, "重做 deletes it again");
  await page.keyboard.press("ControlOrMeta+Z");
  await eventually(() => linksOf(h, L), full, "the last state saved");
  await visible(mark(page, "R1").locator(".loop-mark-name", { hasText: "成長引擎" }));

  // 7. copied as Mermaid; Mermaid pasted: signs and a delay read, joined to 想法; a line whose words are no sign: nothing
  //    pasted, and said so
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: h.baseUrl });
  const setClipboard = (text: string) => page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await click(page, "閱讀量");
  await click(page, "想法", ["Shift"]);
  await page.keyboard.press("ControlOrMeta+C");
  await eventually(() => page.evaluate(() => navigator.clipboard.readText()),
    'flowchart LR\n  n1["閱讀量"]\n  n2["想法"]\n  n1 -->|"+"| n2\n', "copied as Mermaid");
  await setClipboard(["```mermaid", "flowchart LR", "  A[想法] -->|−| B[焦慮]", "  B -->|+ 延遲| A", "```"].join("\n"));
  await page.keyboard.press("ControlOrMeta+V");
  await visible(await varAt(page, "焦慮"));
  await eventually(async () => (await linksOf(h, L)).filter((l) => l.includes("焦慮")), sorted(["想法 -→ 焦慮", "焦慮 +→ 想法 延遲"]), "joined to 想法, signs and 延遲 read");
  equal((await texts(page)).filter((t) => t === "想法").length, 1, "想法 not pasted twice");
  const before = (await diagramOf(h, L)).nodes.length;
  await setClipboard("flowchart LR\n  X[甲] -->|很多| Y[乙]");
  await page.keyboard.press("ControlOrMeta+V");
  await visible(page.getByRole("status").filter({ hasText: "有 1 行看不懂，沒有貼上" }));
  equal((await texts(page)).includes("甲"), false, "nothing of it drawn");
  equal((await diagramOf(h, L)).nodes.length, before, "nothing of it on the server");

  // 8. [[ in a variable mentions an article; its link opens the article (its 被提到 leading back to the variable is
  //    ?focus=, as search in 9, and mindmap's)
  const article = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "刻意練習", body: "一萬小時" }) })).json()).id as string;
  await click(page, "休息");
  await page.keyboard.press("F2");
  await typing(page);
  await page.keyboard.type(" 見 [[刻意練");
  await visible(page.locator(".mention-menu-item", { hasText: "刻意練習" }));
  await page.keyboard.press("Enter");
  await gone(page.locator(".mention-menu"));
  await page.keyboard.press("Enter");
  await eventually(async () => (await diagramOf(h, L)).nodes.find((n) => n.text.startsWith("休息"))?.text, `休息 見 [[${article}|刻意練習]]`, "the mention saved");
  await (await varAt(page, "休息 見 刻意練習")).locator("a.mention").click();
  await page.waitForURL(`${h.baseUrl}/read/${article}`);

  // 9. search finds a variable; the result opens the diagram with it selected
  await page.goto(`${h.baseUrl}/search?q=${encodeURIComponent("焦慮")}`);
  const hit = page.locator(".hit", { hasText: "焦慮" }).first();
  await visible(hit);
  await hit.locator(".hit-head a").click();
  await page.waitForURL(`${h.baseUrl}/s/${L}`);
  await eventually(() => selectedTexts(page), ["焦慮"], "the found variable selected");

  // 10. two tabs both typing in one variable: the later save gives way to the first, with a notice (a variable added in
  //     one showing in the other is the same polling and merge on every diagram: mindmap)
  const T = await newDiagram(h, "兩個分頁");
  const [shared] = await seedChain(h, T, ["共同的變數"]);
  const left = await h.newPage({ loggedIn: true });
  const rightTab = await left.context().newPage();
  await openDiagram(left, h, T);
  await openDiagram(rightTab, h, T);
  await click(rightTab, "共同的變數");
  await rightTab.keyboard.press("F2");
  await typing(rightTab);
  await click(left, "共同的變數");
  await left.keyboard.press("F2");
  await typing(left);
  await left.keyboard.type("，左邊改的");
  await left.keyboard.press("Enter");
  await eventually(async () => (await getElements(h, T)).find((e) => e.id === shared)?.text, "共同的變數，左邊改的", "the first edit saved");
  await rightTab.keyboard.type("，右邊改的");
  await rightTab.waitForTimeout(2500);
  await rightTab.keyboard.press("Enter");
  await visible(rightTab.getByRole("status").filter({ hasText: "有 1 個變數或連線在別的地方改過，已換成最新的內容" }));
  await eventually(async () => (await texts(rightTab)).includes("共同的變數，左邊改的"), true, "the later tab shows the first edit");
  equal((await getElements(h, T)).find((e) => e.id === shared)?.text, "共同的變數，左邊改的", "the later edit did not overwrite it");
  await left.context().close();

  // 11. a phone: a tapped variable gets ＋ 下一個, 連到…, 編輯 and 刪除; a tapped link ＋／−, 延遲, 反轉 and 刪除; 迴路 in
  //     the name's menu is a drawer
  const P = await newDiagram(h, "手機的迴路");
  await seedChain(h, P, ["手機甲", "手機乙"]);
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await openDiagram(phone, h, P);
  equal(await phone.getByRole("button", { name: "AI 生成" }).count(), 0, "no AI button in a phone's bar");
  await (await varAt(phone, "手機乙")).locator(".loop-words").tap();
  const varBar = phone.getByRole("toolbar", { name: "變數" });
  await varBar.getByRole("button", { name: "＋ 下一個" }).tap();
  await typing(phone);
  await phone.keyboard.type("手機加的");
  await phone.keyboard.press("Enter");
  await (await varAt(phone, "手機加的")).locator(".loop-words").tap();
  await varBar.getByRole("button", { name: "連到…" }).tap();
  await (await varAt(phone, "手機甲")).locator(".loop-words").tap();
  await eventually(async () => (await linksOf(h, P)).includes("手機加的 +→ 手機甲"), true, "連到… on a phone");
  await (await varAt(phone, "手機甲")).locator(".loop-words").tap();
  await varBar.getByRole("button", { name: "編輯" }).tap();
  await typing(phone);
  await phone.keyboard.type("（改）");
  await phone.keyboard.press("Enter");
  await eventually(async () => (await linksOf(h, P)).includes("手機加的 +→ 手機甲（改）"), true, "編輯 on a phone");
  await visible(mark(phone, "R1"));
  const back = (await linkId(h, P, "手機加的", "手機甲（改）"))!;
  const at = await linePoint(phone, back);
  await phone.touchscreen.tap(at.x, at.y);
  const linkBar = phone.getByRole("toolbar", { name: "連線" });
  await linkBar.getByRole("button", { name: "＋／−" }).tap();
  await linkBar.getByRole("button", { name: "延遲" }).tap();
  await eventually(async () => (await linksOf(h, P)).includes("手機加的 -→ 手機甲（改） 延遲"), true, "＋／− and 延遲 on a phone");
  await visible(mark(phone, "B1"));
  await linkBar.getByRole("button", { name: "反轉" }).tap();
  await eventually(async () => (await linksOf(h, P)).includes("手機甲（改） -→ 手機加的 延遲"), true, "反轉 on a phone");
  await linkBar.getByRole("button", { name: "刪除" }).tap();
  await eventually(async () => (await linksOf(h, P)).some((l) => l.startsWith("手機甲（改） -→")), false, "刪除 on a phone");
  await (await varAt(phone, "手機乙")).locator(".loop-words").tap();
  await varBar.getByRole("button", { name: "刪除" }).tap();
  await eventually(async () => (await texts(phone)).includes("手機乙"), false, "a variable deleted on a phone");
  await phone.locator(".space-menu-button").tap();
  // (AI is 問 AI's ✨, not in the board's menu: agent-mindmap)
  await visible(phone.getByRole("menuitem", { name: "迴路" }));
  equal(await phone.getByRole("menuitem", { name: "AI 生成" }).count(), 0, "no AI 生成 in the board's menu");
  await phone.getByRole("menuitem", { name: "迴路" }).tap();
  await visible(phone.locator(".diagram-dock.drawer").getByRole("dialog", { name: "迴路" }));
  await phone.context().close();

  equal(errors, [], "no errors on the page");
}
