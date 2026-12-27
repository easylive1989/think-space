import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, getElements, putElements, shapeElement } from "../fixtures";

type Box = { x: number; y: number; width: number; height: number };
const box = async (page: Page, sel: string): Promise<Box> => (await page.locator(sel).first().boundingBox())!;
const centerY = (b: Box) => b.y + b.height / 2;
const right = (b: Box) => b.x + b.width;

/** `screen`: the monitor's width, when wider than the window (Excalidraw's buttons are larger past 1920px) */
async function open(h: Harness, spaceId: string, width: number, loggedIn: boolean, screen = width) {
  const context = await h.browser.newContext({ viewport: { width, height: 900 }, screen: { width: screen, height: 1440 }, locale: "zh-TW", reducedMotion: "reduce" });
  if (loggedIn) await context.request.post(`${h.baseUrl}/api/auth/login`, { data: { password: h.password } });
  const page = await context.newPage();
  await page.goto(`${h.baseUrl}/s/${spaceId}`);
  await visible(page.locator(".card"));
  await page.waitForTimeout(500);
  return page;
}

/** the space's own controls sit in Excalidraw's top row: the title at the left edge (no ☰ menu) left of the tool
 * island, search and 資訊 left of the library button */
async function inTopRow(page: Page, width: number) {
  const island = await box(page, ".App-toolbar");
  const library = await box(page, ".default-sidebar-trigger");
  const title = await box(page, ".canvas-title");
  const nav = await box(page, ".canvas-nav");
  const near = (a: number, b: number, what: string) => {
    if (Math.abs(a - b) > 4) throw new Error(`${width}px: ${what} is off the top row (${a} vs ${b})`);
  };
  near(centerY(title), centerY(island), "space title");
  near(centerY(nav), centerY(island), "search buttons");
  equal(await page.locator(".main-menu-trigger:visible").count(), 0, `${width}px: Excalidraw's ☰ menu`);
  const canvas = await box(page, ".excalidraw");
  if (title.x - canvas.x > 20) throw new Error(`${width}px: title is not at the canvas's left edge (${title.x - canvas.x})`);
  if (right(title) > island.x) throw new Error(`${width}px: title runs into the tool island (${right(title)} > ${island.x})`);
  if (nav.x < right(island)) throw new Error(`${width}px: search buttons run into the tool island`);
  if (right(nav) > library.x) throw new Error(`${width}px: search buttons cover the library button`);
  if (library.x - right(nav) > 16) throw new Error(`${width}px: search buttons are not next to the library button`);
}

/** the card buttons are along the bottom, between Excalidraw's zoom and undo and its help, and nowhere else */
async function cardBarAtBottom(page: Page, width: number) {
  const bar = await box(page, ".card-bar");
  const zoom = await box(page, ".layer-ui__wrapper__footer-left");
  const help = await box(page, ".layer-ui__wrapper__footer-right");
  if (Math.abs(centerY(bar) - centerY(zoom)) > 8) throw new Error(`${width}px: card bar is off the bottom row`);
  if (bar.x < right(zoom)) throw new Error(`${width}px: card bar covers undo (${bar.x} < ${right(zoom)})`);
  if (right(bar) > help.x) throw new Error(`${width}px: card bar covers help (${right(bar)} > ${help.x})`);
  // under the tool island when there is room for it
  if (width >= 1280) {
    const island = await box(page, ".App-toolbar");
    const off = Math.abs(bar.x + bar.width / 2 - (island.x + island.width / 2));
    if (off > 8) throw new Error(`${width}px: card bar is not under the tool island (${off}px off)`);
  }
  // every button keeps its name, words shown or not; these three are all of them (rectangle, ellipse and plain text
  // cards are gone, 2026-11-18; AI is 問 AI's ✨, 2026-12-16)
  for (const name of ["新增便利貼", "嵌入網頁或影片", "畫線"]) {
    await visible(page.locator(".card-bar").getByRole("button", { name, exact: true }));
  }
  equal(await page.locator(".card-bar").getByRole("button").count(), 3, `${width}px: the card bar's buttons`);
  equal(await page.locator(".canvas-add").count(), 0, `${width}px: a phone's ＋ too`);
}

/** a library as libraries.excalidraw.com serves it: two items, one rectangle each */
const LIBRARY_URL = "https://libraries.excalidraw.com/libraries/test/think-test.excalidrawlib";
const rect = (id: string, x: number) => ({
  id, type: "rectangle", x, y: 0, width: 80, height: 40, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
  fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null,
  roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
});
const LIBRARY = {
  type: "excalidrawlib", version: 2, source: "https://libraries.excalidraw.com",
  libraryItems: [
    { id: "think-lib-a", status: "published", created: 1, name: "伺服器", elements: [rect("lib-a-e", 0)] },
    { id: "think-lib-b", status: "published", created: 1, name: "資料庫", elements: [rect("lib-b-e", 0)] },
  ],
};

const stored = async (h: Harness) => ((await (await h.api("/api/library")).json()).items as { id: string }[]).map((i) => i.id).sort();

async function openLibrarySpace(h: Harness, page: Page, spaceId: string, hash = "") {
  await page.goto(`${h.baseUrl}/s/${spaceId}${hash}`);
  await visible(page.locator(".card"));
}

/** the library's items shown in Excalidraw's library panel */
async function shownItems(page: Page) {
  if (!(await page.locator(".layer-ui__library").count())) await page.locator(".default-sidebar-trigger").first().click();
  await visible(page.locator(".layer-ui__library"));
  return page.locator(".library-unit");
}

/** the Excalidraw library (one for the whole site, kept on the server): added from libraries.excalidraw.com's
 * 「Add to Excalidraw」, it stays after a reload and shows in every space. First, while the library is still empty */
async function library(h: Harness) {
  const A = await createSpace(h, "架構圖");
  const B = await createSpace(h, "另一個白板");
  await putElements(h, A, [card("sticky", "A", { x: 0, y: 0 })]);
  await putElements(h, B, [card("sticky", "B", { x: 0, y: 0 })]);
  equal(await stored(h), [], "the library starts empty");

  const page = await h.newPage({ loggedIn: true });
  // libraries.excalidraw.com, stood in for (never reached)
  let fetched = 0;
  await page.route("https://libraries.excalidraw.com/**", (route) => {
    fetched++;
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(LIBRARY) });
  });
  // Excalidraw asks before adding a library that another window sent
  const asked: string[] = [];
  page.on("dialog", (d) => { asked.push(d.message()); void d.accept(); });

  // 「Add to Excalidraw」 sends the browser back to the space with the library's address after #addLibrary=
  await openLibrarySpace(h, page, A, `#addLibrary=${encodeURIComponent(LIBRARY_URL)}&token=elsewhere`);
  await eventually(() => stored(h), ["think-lib-a", "think-lib-b"], "the library is kept on the server");
  equal(fetched, 1, "the library was fetched once");
  equal(asked.length, 1, "the owner was asked first");
  await eventually(async () => (await shownItems(page)).count(), 2, "the library panel shows the items");
  equal(new URL(page.url()).hash.includes("addLibrary"), false, "the address no longer asks to add it");

  // still there after a reload, and in another space
  await page.reload();
  await visible(page.locator(".card"));
  await eventually(async () => (await shownItems(page)).count(), 2, "after a reload");
  await openLibrarySpace(h, page, B);
  await eventually(async () => (await shownItems(page)).count(), 2, "in another space");
  await page.context().close();
}

export async function run(h: Harness) {
  await library(h);

  const short = await createSpace(h, "非理性繁榮");
  const long = await createSpace(h, "一本名字非常非常非常長的書：關於非理性繁榮、市場泡沫與群眾的瘋狂");
  for (const id of [short, long]) await putElements(h, id, [card("sticky", "便利貼", { x: 0, y: 0 })]);

  // 1. wide screens: one row, short and long names alike (long names are cut with an ellipsis); the card buttons
  // along the bottom
  for (const width of [1280, 1440, 1680]) {
    for (const id of [short, long]) {
      const page = await open(h, id, width, true);
      await inTopRow(page, width);
      if (id === short) await cardBarAtBottom(page, width);
      await page.context().close();
    }
  }

  // the library sidebar opens on the library, with no tabs (no canvas search, no library tab beside it)
  {
    const page = await open(h, short, 1440, true);
    await page.locator(".default-sidebar-trigger").click();
    await visible(page.locator(".default-sidebar .layer-ui__library"));
    equal(await page.locator(".default-sidebar .sidebar-tab-trigger:visible").count(), 0, "sidebar tabs");
    await page.context().close();
  }

  // on a monitor over 1920px Excalidraw's tool island is wider: the title still stops short of it
  {
    const page = await open(h, long, 1280, true, 2560);
    await inTopRow(page, 1280);
    await cardBarAtBottom(page, 1280);
    await page.context().close();
  }

  // the 資訊 panel opens just under the row its button is in, not a row lower: in the top row on wide screens (on a
  // monitor over 1920px too, where Excalidraw's island is taller), under the title and search when they stack
  for (const [width, screen] of [[1440, 1440], [1280, 2560], [1024, 1024]] as const) {
    const page = await open(h, short, width, true, screen);
    await page.getByRole("button", { name: "資訊" }).click();
    const panel = await box(page, ".info-panel");
    const rowBottom = Math.max(...await Promise.all([".App-toolbar", ".canvas-nav"].map(async (s) => {
      const b = await box(page, s);
      return b.y + b.height;
    })));
    const gap = panel.y - rowBottom;
    if (gap < 4 || gap > 16) throw new Error(`${width}px (${screen}px screen): 資訊 panel is ${gap}px under its row`);
    await page.context().close();
  }

  // 2. the full name is still available on hover when it is cut
  {
    const page = await open(h, long, 1280, true);
    equal(await page.locator(".canvas-title .space-menu-button").getAttribute("title"),
      "一本名字非常非常非常長的書：關於非理性繁榮、市場泡沫與群眾的瘋狂", "full name on hover");
    // the sticky's colours appear only while it is selected, in Excalidraw's panel on the left
    equal(await page.getByRole("button", { name: /便利貼顏色/ }).count(), 0, "sticky colours with nothing selected");
    const c = await box(page, ".card");
    await page.mouse.click(c.x + c.width / 2, c.y + 4);
    await visible(page.locator(".App-menu__left").getByRole("button", { name: /便利貼顏色/ }));
    await page.context().close();
  }

  // 3. too narrow for one row: the title and search move under it instead of covering the tool island; the card
  // buttons stay along the bottom, icons alone when the words do not fit
  for (const width of [1024, 800, 750]) {
    const page = await open(h, short, width, true);
    const island = await box(page, ".App-toolbar");
    const head = await box(page, ".canvas-head");
    if (head.y < island.y + island.height) throw new Error(`${width}px: the title overlaps the top row`);
    await cardBarAtBottom(page, width);
    // visually hidden words are a 1px box
    equal((await box(page, ".card-bar button span")).width > 2, width >= 1000, `${width}px: words on the card buttons`);
    await page.context().close();
  }

  // 5. Excalidraw's rectangle, diamond and ellipse tools are there, shortcuts included
  for (const device of ["desktop", "phone"] as const) {
    const page = await h.newPage({ loggedIn: true, device });
    await page.goto(`${h.baseUrl}/s/${short}`);
    await visible(page.locator(".card"));
    const tool = (name: string) => page.locator(`input[data-testid="toolbar-${name}"]`).first();
    for (const name of ["rectangle", "diamond", "ellipse", "arrow"]) await visible(tool(name));
    // Excalidraw has no footer on a phone: the card buttons open from a ＋ at the bottom right, beside its bottom bar,
    // which holds only undo and redo (no ☰ menu), at the left; 問 AI right above the ＋; nothing on top of anything
    if (device === "phone") {
      equal(await page.locator(".card-bar").count(), 0, "phone card bar");
      equal(await page.getByRole("button", { name: "新增便利貼" }).count(), 0, "card buttons under the title");
      equal(await page.locator(".main-menu-trigger:visible").count(), 0, "a phone's ☰ menu");
      const plus = page.getByRole("button", { name: "新增卡片" });
      const fab = page.getByRole("button", { name: "問 AI", exact: true });
      const bottomBar = await box(page, ".App-bottom-bar .App-toolbar");
      const p = (await plus.boundingBox())!;
      const f = (await fab.boundingBox())!;
      const view = page.viewportSize()!;
      equal(bottomBar.x < 30 && bottomBar.width < view.width / 2, true, "a short bottom bar at the left");
      equal(right(bottomBar) < p.x, true, "the bottom bar clear of the ＋");
      equal(Math.abs(centerY(p) - centerY(bottomBar)) < 4, true, "the ＋ beside the bottom bar");
      equal(f.y + f.height <= p.y && Math.round(right(f)) === Math.round(right(p)), true, "問 AI right above the ＋");
      // the title, search and 資訊 at the left, clear of Excalidraw's lock and hand down the right edge
      const misc = await box(page, ".mobile-misc-tools-container");
      for (const sel of [".canvas-head .canvas-title", ".canvas-head .canvas-nav"]) {
        const b = await box(page, sel);
        equal(right(b) <= misc.x, true, `${sel} clear of Excalidraw's tools at the right`);
      }
      equal((await box(page, ".canvas-head")).x < 20, true, "the title at the left");
      // the space's menu holds 匯出圖片, which opens Excalidraw's own dialog; 問 AI keeps out of its way
      await page.locator(".canvas-head .space-menu-button").tap();
      await page.getByRole("menuitem", { name: "匯出圖片…" }).tap();
      await visible(page.locator(".ImageExportModal"));
      await eventually(() => fab.isVisible(), false, "問 AI under the export dialog");
      await page.keyboard.press("Escape");
      await gone(page.locator(".ImageExportModal"));
      await eventually(() => fab.isVisible(), true, "問 AI back");
      const cards = await page.locator(".card").count();
      await plus.tap();
      await visible(page.getByRole("menu", { name: "新增卡片" }));
      equal(await fab.isVisible(), false, "問 AI out of the way of the ＋'s choices");
      equal(await page.getByRole("menuitem").allInnerTexts(),
        ["新增便利貼", "嵌入網頁或影片", "畫線"], "the ＋'s choices");
      await page.getByRole("menuitem", { name: "新增便利貼" }).tap();
      await gone(page.getByRole("menu"));
      await eventually(() => page.locator(".card").count(), cards + 1, "a sticky added from the ＋");
      await page.keyboard.press("Escape");
      // and so do a selected card's settings, as Excalidraw shows its own panel only on request
      const c = await box(page, ".card");
      await page.touchscreen.tap(c.x + c.width / 2, c.y + c.height / 2);
      await visible(page.locator(".canvas-selection").getByRole("button", { name: "字體大小 特大" }));
      equal(await page.locator(".ts-card-panel").count(), 0, "card settings in Excalidraw's panel on a phone");
      equal(right(await box(page, ".canvas-selection")) <= misc.x, true, "the card settings clear of Excalidraw's tools");
      // a long name gives way, never the buttons beside it
      const long = await createSpace(h, "資料結構與演算法的期末複習：紅黑樹、B 樹與動態規劃的整理");
      await page.goto(`${h.baseUrl}/s/${long}`);
      await visible(page.locator(".canvas-head .canvas-nav"));
      const nav = await box(page, ".canvas-head .canvas-nav");
      equal(right(nav) <= misc.x, true, "search and 資訊 on the screen beside a long name");
      equal(await page.locator(".canvas-head .space-name").evaluate((n) => n.scrollWidth > n.clientWidth), true, "a long name cut short");
      await page.goto(`${h.baseUrl}/s/${short}`);
      await visible(page.locator(".card"));
      // turned sideways too, though wider than a phone held upright; its choices in two columns, all on the screen
      await page.setViewportSize({ width: 844, height: 390 });
      await plus.waitFor();
      equal(await page.locator(".card-bar").count(), 0, "sideways phone card bar");
      await plus.tap();
      const list = await box(page, ".canvas-add .menu-list");
      equal(list.y >= 0 && list.height < 260, true, "the sideways ＋'s choices fit");
    }
    if (device === "desktop") {
      await page.mouse.click(700, 600);
      for (const [key, name] of [["2", "rectangle"], ["3", "diamond"], ["4", "ellipse"]] as const) {
        await page.keyboard.press(key);
        equal(await tool(name).isChecked(), true, `${name} after ${key}`);
      }
    }
    await page.context().close();
  }

  // 6. 吸附至物件 starts on in every space, and can still be turned off from the context menu
  {
    const page = await open(h, short, 1440, true);
    const snap = page.locator('[data-testid="objectsSnapMode"] button');
    const menu = async () => {
      await page.mouse.click(700, 600, { button: "right" });
      await visible(snap);
    };
    await menu();
    equal(await snap.evaluate((b) => b.classList.contains("checkmark")), true, "snap to objects on by default");
    await snap.click();
    await menu();
    equal(await snap.evaluate((b) => b.classList.contains("checkmark")), false, "snap to objects after turning it off");
    await page.context().close();
  }

  // 6b. what is drawn new takes the board's look (ADR 0078): straight lines 2 wide, solid, round corners, Nunito and
  // straight arrows; nothing in Excalidraw's panel was touched
  {
    const id = await createSpace(h, "新圖形的樣子");
    await putElements(h, id, [card("sticky", "想法", { x: 0, y: 0 })]);
    const page = await open(h, id, 1440, true);
    await page.mouse.click(700, 600);
    const drag = async (key: string, from: [number, number], to: [number, number]) => {
      await page.keyboard.press(key);
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 8 });
      await page.mouse.up();
      await page.keyboard.press("Escape");
    };
    await drag("2", [600, 500], [760, 580]);
    await drag("a", [800, 540], [1000, 540]);
    await page.keyboard.press("t");
    await page.mouse.click(600, 700);
    await page.keyboard.type("新的字");
    await page.keyboard.press("Escape");
    const drawn = async () => {
      const els = (await getElements(h, id)).filter((r) => r.kind === "shape").map((r) => r.data as Record<string, any>);
      const of = (type: string) => els.find((e) => e.type === type);
      const rect = of("rectangle"), arrow = of("arrow"), text = of("text");
      if (!rect || !arrow || !text) return `not saved yet: ${els.map((e) => e.type).join(",")}`;
      return JSON.stringify({
        rect: [rect.roughness, rect.strokeWidth, rect.strokeStyle, rect.fillStyle, rect.roundness?.type ?? null],
        arrow: [arrow.roughness, arrow.strokeWidth, arrow.roundness, arrow.elbowed, arrow.endArrowhead],
        text: text.fontFamily,
      });
    };
    await eventually(drawn, JSON.stringify({ rect: [0, 2, "solid", "solid", 3], arrow: [0, 2, null, false, "arrow"], text: 6 }), "a new shape, arrow and text");
    await page.context().close();
  }

  // 7. one panel for the selection: a card's settings sit at the top of Excalidraw's own panel and stay there as
  // Excalidraw redraws it; nothing is left at the top right. With only cards selected, 背景 and 填滿 go and the
  // settings of the card's thin frame fold under 外框.
  {
    const id = await createSpace(h, "一個面板");
    const idea = card("sticky", "想法", { x: 0, y: 0 });
    await putElements(h, id, [idea, shapeElement("rectangle", 400, 0, 160, 100)]);
    const page = await open(h, id, 1440, true);
    const column = page.locator(".App-menu__left .panelColumn");
    const oursFirst = async (what: string) =>
      equal(await column.evaluate((el) => el.firstElementChild?.className), "ts-card-panel", `card settings first ${what}`);
    const row = (sel: string) => column.locator(`:scope > :has(${sel})`);
    const shown = async (sel: string) => (await row(sel).count()) > 0 && (await row(sel).isVisible());
    const selectCard = async () => {
      const c = await box(page, ".card");
      await page.mouse.click(c.x + c.width / 2, c.y + 4);
      await visible(column.getByRole("button", { name: "字體大小 小" }));
    };
    await selectCard();
    await oursFirst("on selecting");
    equal(await page.locator(".canvas-selection").count(), 0, "settings at the top right");
    equal(await page.locator(".canvas-title").getByRole("button", { name: "關聯" }).count(), 0, "關聯 in the title");
    await visible(column.getByRole("button", { name: /^關聯：被提到 0/ }));
    equal(await shown('[data-testid="color-top-pick-transparent"]'), false, "背景 for cards");
    equal(await shown('[data-testid="fill-hachure"]'), false, "填滿 for cards");
    for (const sel of ['[data-testid="color-top-pick-#1e1e1e"]', '[name="stroke-width"]', '[name="edges"]']) {
      equal(await shown(sel), false, `${sel} before opening 外框`);
    }
    // G and S, Excalidraw's keys for those colour pickers, open nothing that is folded away
    for (const key of ["g", "s"]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(200);
      equal(await page.locator(".color-picker-content--default").count(), 0, `colour picker after ${key}`);
    }
    await column.getByRole("button", { name: "外框" }).click();
    for (const sel of ['[data-testid="color-top-pick-#1e1e1e"]', '[name="stroke-width"]', '[name="edges"]']) {
      equal(await shown(sel), true, `${sel} after opening 外框`);
    }
    equal(await shown('[data-testid="color-top-pick-transparent"]'), false, "背景 after opening 外框");
    // Excalidraw redraws its panel as its own settings change; ours stays first
    await column.locator('label:has([data-testid="strokeWidth-bold"])').click();
    await oursFirst("after Excalidraw's own setting");
    // (that the size is saved with the card is canvas 4b's)
    await column.getByRole("button", { name: "字體大小 特大" }).click();
    // keys on its buttons stay off the canvas: Delete leaves the card
    await column.getByRole("button", { name: "字體大小 小" }).focus();
    await page.keyboard.press("Delete");
    await page.waitForTimeout(300);
    equal(await page.locator(".card").count(), 1, "cards after Delete on a settings button");
    // nothing selected, then the card again: Excalidraw makes a new panel, and ours goes first in it
    await page.mouse.click(1200, 700);
    await gone(column);
    await selectCard();
    await oursFirst("on selecting again");
    await column.getByRole("button", { name: "外框" }).click();
    equal(await shown('[name="stroke-width"]'), false, "frame settings after closing 外框");
    // a card and one of Excalidraw's own shapes: the card's settings, and Excalidraw's all there for the shape
    const c = await box(page, ".card");
    const scale = c.width / idea.data.width;
    const rect = { x: c.x + c.width / 2 + 480 * scale, y: c.y + c.height / 2 + 50 * scale };
    await page.keyboard.down("Shift");
    await page.mouse.click(rect.x, rect.y);
    await page.keyboard.up("Shift");
    await visible(column.getByRole("button", { name: "字體大小 小" }));
    equal(await column.getByRole("button", { name: "外框" }).count(), 0, "外框 for a card and a rectangle");
    equal(await shown('[data-testid="color-top-pick-transparent"]'), true, "背景 for a card and a rectangle");
    // the shape alone: its settings as they were, nothing of the cards'
    await page.mouse.click(1200, 700);
    await gone(column);
    await page.mouse.click(rect.x, rect.y);
    await visible(column);
    await gone(column.getByRole("button", { name: "字體大小 小" }));
    equal(await column.getByRole("button", { name: "外框" }).count(), 0, "外框 for a rectangle");
    equal(await shown('[data-testid="color-top-pick-transparent"]'), true, "背景 for a rectangle");
    equal(await shown('[name="stroke-width"]'), true, "筆跡寬度 for a rectangle");
    // and G opens its colour picker: the key that opened nothing for a card does reach the canvas
    await page.keyboard.press("g");
    await visible(page.locator(".color-picker-content--default"));
    await page.keyboard.press("Escape");
    await visible(column.getByRole("button", { name: /^關聯/ }));
    await page.context().close();
  }
}
