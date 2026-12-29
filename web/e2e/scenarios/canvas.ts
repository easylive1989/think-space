import type { Page } from "playwright-core";
import sharp from "sharp";
import type { Harness } from "../harness";
import { equal, eventually, gone, nextDialog, visible } from "../assert";
import { focusCanvas } from "../measure";
import { arrowBetween, card, createSpace, embed, fakeThirdParties, frame, getElements, putElements, syncLight } from "../fixtures";
import { TO_END, TO_START } from "../keys";

const cardBox = (page: Page, text: string) => page.locator(".card", { hasText: text });
async function centerOf(page: Page, text: string) {
  const box = (await cardBox(page, text).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function open(h: Harness, spaceId: string, loggedIn = true) {
  const page = await h.newPage({ loggedIn });
  await page.goto(`${h.baseUrl}/s/${spaceId}`);
  return page;
}
/** the editor must end up with keyboard focus, or the first keys would trigger Excalidraw shortcuts */
const editorFocused = (page: Page, selector: string) =>
  page.waitForFunction((sel) => !!document.activeElement?.closest(sel), selector, { timeout: 5000 });
/** opens the card's editor and selects its first `count` characters */
async function selectStart(page: Page, text: string, count: number) {
  const box = (await cardBox(page, text).first().boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  // the editor has focus and has put the caret at the end (a frame after it opens)
  await page.waitForFunction(() => !!document.activeElement?.closest(".card-editor .tiptap"), undefined, { timeout: 5000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  // the caret can land at the end later than that (after a reload, while the card's styles load) and undo the
  // selection: select again until it holds
  for (let tries = 0; ; tries++) {
    await page.keyboard.press(TO_START);
    for (let i = 0; i < count; i++) await page.keyboard.press("Shift+ArrowRight");
    await page.waitForTimeout(200);
    if ((await page.evaluate(() => String(window.getSelection()).length)) === count || tries === 4) return;
  }
}
const texts = async (h: Harness, s: string) => (await getElements(h, s)).map((e) => e.text).sort();

export async function run(h: Harness) {
  // 1. new sticky is saved and survives a reload
  {
    const s = await createSpace(h, "便利貼");
    const page = await open(h, s);
    await page.getByRole("button", { name: "新增便利貼" }).click();
    await page.locator(".card-editor .tiptap").fill("第一張便利貼");
    await page.keyboard.press("Escape");
    await eventually(() => texts(h, s), ["第一張便利貼"], "saved sticky");
    // the canvas says nothing itself: the ribbon's light does (its details on the 同步與備份 page)
    equal(/已存|儲存中|未儲存|已同步/.test(await page.locator(".canvas-title").innerText()), false, "no save status in the title");
    await visible(syncLight(page, "saved"));
    equal((await getElements(h, s))[0]!.data && ((await getElements(h, s))[0]!.data as any).customData, { kind: "sticky" }, "stored customData");
    await page.reload();
    await visible(cardBox(page, "第一張便利貼"));
  }

  // 2. editing a sticky note keeps its mention
  {
    const s = await createSpace(h, "提及");
    await putElements(h, s, [card("sticky", "標題\n參考 [[x1|別張]]", { x: 0, y: 0 })]);
    const page = await open(h, s);
    const c = await centerOf(page, "標題");
    await page.mouse.dblclick(c.x, c.y);
    await visible(page.locator(".tiptap"));
    await editorFocused(page, ".tiptap");
    await page.keyboard.press("End");
    await page.keyboard.type(" 補充");
    await page.keyboard.press("Escape");
    await eventually(() => texts(h, s), ["標題\n參考 [[x1|別張]] 補充"], "sticky with mention");
  }

  // 2b. words typed into a card are saved while it is still open, and undone as one
  {
    const s = await createSpace(h, "邊打邊存");
    await putElements(h, s, [card("sticky", "原本", { x: 0, y: 0 })]);
    const page = await open(h, s);
    const c = await centerOf(page, "原本");
    await page.mouse.dblclick(c.x, c.y);
    await editorFocused(page, ".card-editor .tiptap");
    await page.keyboard.press("End");
    await page.keyboard.type("的字");
    await eventually(() => texts(h, s), ["原本的字"], "saved while the card is still open");
    await visible(page.locator(".card-editor .tiptap"));
    await page.keyboard.type("還有");
    await page.keyboard.press("Escape");
    await eventually(() => texts(h, s), ["原本的字還有"], "saved at the end");
    await focusCanvas(page);
    await page.keyboard.press("ControlOrMeta+z");
    await eventually(() => texts(h, s), ["原本"], "everything typed is undone at once");
  }

  // 2c. a save whose answer is lost on the way does not hold back what is typed after it
  {
    const s = await createSpace(h, "回應掉了");
    await putElements(h, s, [card("sticky", "第一版", { x: 0, y: 0 })]);
    const page = await open(h, s);
    let lost = 0;
    await page.route(`**/api/spaces/${s}/elements`, async (route) => {
      if (route.request().method() !== "PUT" || lost > 0) return route.fallback();
      lost++;
      await route.fetch();
      await route.abort("connectionreset");
    });
    for (const more of ["二", "三"]) {
      const c = await centerOf(page, "第一版");
      await page.mouse.dblclick(c.x, c.y);
      await editorFocused(page, ".card-editor .tiptap");
      await page.keyboard.press("End");
      await page.keyboard.type(more);
      await page.keyboard.press("Escape");
      if (more === "二") await eventually(async () => lost, 1, "the first save's answer is lost");
    }
    await eventually(() => texts(h, s), ["第一版二三"], "what was typed after it is saved");
    await visible(syncLight(page, "saved"));
    equal(await page.getByText("這個白板有新的變更").count(), 0, "its own save is not taken for someone else's");
  }

  // 3. double-click edits a card even while another one is active
  {
    const s = await createSpace(h, "雙擊");
    await putElements(h, s, [card("sticky", "甲卡", { x: 0, y: 0 }), card("sticky", "乙卡", { x: 400, y: 0 })]);
    const page = await open(h, s);
    const a = await centerOf(page, "甲卡");
    await page.mouse.click(a.x, a.y);
    await page.mouse.click(a.x, a.y);
    const b = await centerOf(page, "乙卡");
    await page.mouse.dblclick(b.x, b.y);
    await visible(page.locator(".card-editor .tiptap"));
    equal(await page.locator(".card-editor .tiptap").innerText(), "乙卡", "editor opened on the double-clicked card");
  }

  // 4. selecting a card hides Excalidraw's link popup
  {
    const s = await createSpace(h, "彈窗");
    await putElements(h, s, [card("sticky", "選我", { x: 0, y: 0 })]);
    const page = await open(h, s);
    const c = await centerOf(page, "選我");
    await page.mouse.click(c.x, c.y);
    // the card is selected (or no popup would be no proof), and Excalidraw's popup for its link stays out of sight
    await visible(page.locator(".canvas-page.ts-card-selected"));
    await page.waitForTimeout(500);
    equal(await page.locator(".excalidraw-hyperlinkContainer").isVisible(), false, "link popup visible");
  }

  // 4a. cards and embeds carry a link but show no ↗ at their top right: nothing drawn, no pointer, no tooltip, and a
  // click there opens nothing
  {
    const s = await createSpace(h, "沒有連結圖示");
    await putElements(h, s, [card("sticky", "有連結的卡", { x: 0, y: 0 }), embed("https://example.org/review", "一篇書評", { x: 600, y: 0 })]);
    for (const loggedIn of [true]) {
      const who = loggedIn ? "owner" : "visitor";
      const page = await h.newPage({ loggedIn });
      await fakeThirdParties(page, { "https://example.org": "<h1>書評頁</h1>" });
      await page.goto(`${h.baseUrl}/s/${s}`);
      await visible(cardBox(page, "有連結的卡"));
      await visible(page.locator(".embed"));
      await page.waitForTimeout(500);
      const cursor = () => page.evaluate(() => (document.querySelector(".excalidraw__canvas.interactive") as HTMLElement).style.cursor);
      const tooltip = page.locator(".excalidraw-tooltip--visible");
      for (const [name, el] of [["card", cardBox(page, "有連結的卡")], ["embed", page.locator(".embed")]] as const) {
        const b = (await el.boundingBox())!;
        // where Excalidraw 0.18.1 puts it: a 14px square 1px right of the top-right corner, 15px above it
        const icon = { x: Math.round(b.x + b.width + 1), y: Math.round(b.y - 15), width: 14, height: 14 };
        const { data, info } = await sharp(await page.screenshot({ clip: icon })).raw().toBuffer({ resolveWithObject: true });
        let blue = 0;
        for (let i = 0; i < data.length; i += info.channels) if (data[i + 2]! > data[i]! + 60) blue++;
        equal(blue, 0, `${who}: icon pixels at the ${name}'s corner`);
        const at = { x: icon.x + 7, y: icon.y + 7 };
        await page.mouse.move(at.x, at.y);
        await page.waitForTimeout(500);
        equal(await cursor() === "pointer", false, `${who}: pointer at the ${name}'s corner`);
        equal(await tooltip.count(), 0, `${who}: tooltip at the ${name}'s corner`);
        const tabs = page.context().pages().length;
        await page.mouse.click(at.x, at.y);
        await page.waitForTimeout(500);
        equal(page.context().pages().length, tabs, `${who}: tabs opened from the ${name}'s corner`);
        equal(new URL(page.url()).pathname, `/s/${s}`, `${who}: page after a click at the ${name}'s corner`);
      }
      const c = await centerOf(page, "有連結的卡");
      await page.mouse.move(c.x, c.y + 40);
      await page.waitForTimeout(500);
      equal(await tooltip.count(), 0, `${who}: tooltip over the card`);
      await page.close();
    }
  }

  // 4b. a selected card's font size is saved with it and shown after a reload
  {
    const s = await createSpace(h, "字體大小");
    await putElements(h, s, [card("sticky", "大字", { x: 0, y: 0 })]);
    const page = await open(h, s);
    const c = await centerOf(page, "大字");
    await page.mouse.click(c.x, c.y);
    await page.getByRole("button", { name: "字體大小 特大" }).click();
    await eventually(async () => ((await getElements(h, s))[0]!.data as any).customData, { kind: "sticky", fontSize: 24 }, "stored font size");
    await page.reload();
    equal(await cardBox(page, "大字").evaluate((el) => getComputedStyle(el).fontSize), "24px", "font size after reload");
  }

  // 4c. a selected card's text alignment is saved with it and lays the text out after a reload
  {
    const s = await createSpace(h, "文字對齊");
    await putElements(h, s, [card("sticky", "底部置右", { x: 0, y: 0 })]);
    const page = await open(h, s);
    const c = await centerOf(page, "底部置右");
    await page.mouse.click(c.x, c.y);
    await page.getByRole("button", { name: "置右" }).click();
    await page.getByRole("button", { name: "置底" }).click();
    await eventually(async () => ((await getElements(h, s))[0]!.data as any).customData,
      { kind: "sticky", textAlign: "right", verticalAlign: "bottom" }, "stored alignment");
    await page.reload();
    const box = cardBox(page, "底部置右");
    equal(await box.evaluate((el) => getComputedStyle(el).textAlign), "right", "text align after reload");
    // the text's box ends at the card's bottom padding
    const gap = await box.evaluate((el) => {
      const text = el.querySelector(".card-text")!.getBoundingClientRect();
      return Math.round((el.getBoundingClientRect().bottom - text.bottom) / (el.getBoundingClientRect().height / (el as HTMLElement).offsetHeight));
    });
    equal(gap, 12, "gap below bottom-aligned text");
    // editing it: a click on the blank part above the text keeps the editor open
    const b = (await box.boundingBox())!;
    await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height - 20);
    await visible(page.locator(".card-editor .tiptap"));
    await page.mouse.click(b.x + b.width / 2, b.y + 20);
    await page.waitForTimeout(300);
    equal(await page.locator(".card-editor .tiptap").count(), 1, "editor open after a click above the text");
  }

  // 4d. the title is `group › name ⌄`: its menu edits the space (the new name shows at once, and stays),
  // copies its link and shows all of it; the owner's own edit is no one else's
  {
    const group = await (await h.api("/api/groups", { method: "POST", body: JSON.stringify({ name: "習慣" }) })).json();
    const s = await createSpace(h, "原子習慣");
    await h.api(`/api/spaces/${s}`, { method: "PATCH", body: JSON.stringify({ groupId: group.id }) });
    await putElements(h, s, [card("sticky", "標題列", { x: 0, y: 0 })]);
    const page = await open(h, s);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: h.baseUrl });
    const title = page.getByRole("button", { name: /原子習慣/ });
    await eventually(() => title.getAttribute("title"), "習慣 › 原子習慣", "group before the name");

    await title.click();
    await page.getByRole("menuitem", { name: "複製連結" }).click();
    equal(await page.evaluate(() => navigator.clipboard.readText()), `${h.baseUrl}/s/${s}`, "copied link");
    await visible(page.getByRole("alert").filter({ hasText: /^已複製連結$/ }));

    await title.click();
    await page.getByRole("menuitem", { name: "編輯白板…" }).click();
    const dialog = page.getByRole("dialog", { name: "編輯白板" });
    await dialog.getByRole("textbox", { name: "名稱" }).fill("原子習慣二版");
    await dialog.getByRole("button", { name: "儲存" }).click();
    await gone(dialog);
    await eventually(() => title.getAttribute("title"), "習慣 › 原子習慣二版", "renamed on the canvas");
    const stored = ((await (await h.api("/api/spaces")).json()) as { id: string; name: string }[]).find((x) => x.id === s)!;
    equal(stored.name, "原子習慣二版", "saved name");
    await title.click();
    await page.getByRole("menuitem", { name: "複製連結" }).click();
    await visible(page.getByRole("alert").filter({ hasText: /^已複製連結$/ }));

    // pan the card away; 顯示全部 brings it back
    const inView = async () => {
      // Excalidraw hides a card it does not draw
      const b = await cardBox(page, "標題列").count() === 0 ? null : await cardBox(page, "標題列").boundingBox();
      return !!b && b.x >= 0 && b.y >= 0 && b.x + b.width <= 1440 && b.y + b.height <= 900;
    };
    await page.mouse.move(700, 450);
    await page.mouse.wheel(0, 4000);
    await eventually(inView, false, "panned away");
    await title.click();
    await page.getByRole("menuitem", { name: "顯示全部" }).click();
    await eventually(inView, true, "shown again");

    // past the next revision check: renaming here is not someone else's change
    await page.waitForTimeout(11_000);
    equal(await page.getByText("這個白板有新的變更").count(), 0, "own edit flagged as someone else's");
    await page.reload();
    await eventually(() => title.getAttribute("title"), "習慣 › 原子習慣二版", "name after a reload");
    await page.context().close();
  }

  // 5. delete, then undo
  {
    const s = await createSpace(h, "刪除");
    await putElements(h, s, [card("sticky", "要刪的", { x: 0, y: 0 })]);
    const page = await open(h, s);
    const c = await centerOf(page, "要刪的");
    await page.mouse.click(c.x, c.y);
    await page.keyboard.press("Delete");
    await eventually(() => texts(h, s), [], "after delete");
    await page.keyboard.press("ControlOrMeta+z");
    await eventually(() => texts(h, s), ["要刪的"], "after undo");
  }

  // 6. closing the tab while still typing keeps the text
  {
    const s = await createSpace(h, "關閉");
    const page = await open(h, s);
    await page.getByRole("button", { name: "新增便利貼" }).click();
    await page.locator(".card-editor .tiptap").fill("快速關閉");
    await page.close({ runBeforeUnload: false });
    await eventually(() => texts(h, s), ["快速關閉"], "text after closing the tab");
  }

  // 7. leaving with unsaved edits asks first, even when /api/auth/me is slow (the unload safeguards are not left out)
  {
    const s = await createSpace(h, "慢登入");
    const page = await h.newPage({ loggedIn: true });
    await page.route("**/api/auth/me", async (r) => { await new Promise((ok) => setTimeout(ok, 2500)); await r.continue(); });
    await page.goto(`${h.baseUrl}/s/${s}`);
    await page.getByRole("button", { name: "新增便利貼" }).click();
    await page.locator(".card-editor .tiptap").fill("慢登入也要存");
    const dialog = nextDialog(page);
    await page.evaluate(() => { location.href = "about:blank"; });
    equal(await dialog, "beforeunload", "unload guard after a slow auth check");
    await eventually(() => texts(h, s), ["慢登入也要存"], "text saved after a slow auth check");
  }

  // 8. the owner gets 找不到 for an unknown board (visitors: privacy)
  {
    const owner = await h.newPage({ loggedIn: true });
    await owner.goto(`${h.baseUrl}/s/does-not-exist`);
    await visible(owner.getByText("找不到這個白板"));
  }

  // 9. arrows bound to cards follow when a card is dragged
  {
    const s = await createSpace(h, "箭頭");
    const a = card("sticky", "起點", { x: 0, y: 0 });
    const b = card("sticky", "終點", { x: 500, y: 0 });
    const arrow = arrowBetween(a, b);
    await putElements(h, s, [a, b, arrow, frame("圖 1", -150, -150, 900, 300)]);
    const page = await open(h, s);
    const before = (await getElements(h, s)).find((e) => e.id === arrow.id)!.data as any;
    const c = await centerOf(page, "起點");
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(c.x, c.y + i * 8);
    await page.mouse.up();
    await eventually(async () => {
      const after = (await getElements(h, s)).find((e) => e.id === arrow.id)!.data as any;
      return JSON.stringify(after.points) !== JSON.stringify(before.points) || after.y !== before.y;
    }, true, "arrow moved with the card");
  }

  // 10. copying words selected in a card copies those words, not Excalidraw's clipboard JSON; a selected card still copies as elements
  {
    const s = await createSpace(h, "複製");
    await putElements(h, s, [card("sticky", "邁入 20 世紀", { x: 0, y: 0 })]);
    const page = await open(h, s);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: h.baseUrl });
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    const c = await centerOf(page, "邁入 20 世紀");
    await page.mouse.dblclick(c.x, c.y);
    await editorFocused(page, ".tiptap");
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("ControlOrMeta+C");
    await eventually(clipboard, "邁入 20 世紀", "copied the selected words");
    await page.keyboard.press("Escape");
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await page.mouse.click(c.x, c.y);
    await page.keyboard.press("ControlOrMeta+C");
    await eventually(async () => (await clipboard()).includes('"excalidraw/clipboard"'), true, "copied the selected card as elements");
  }

  // 11. leaving through the app while saves are failing keeps retrying in the background
  {
    const s = await createSpace(h, "離線");
    const page = await open(h, s);
    await page.route("**/api/spaces/*/elements", (r) => (r.request().method() === "PUT" ? r.abort() : r.continue()));
    await page.getByRole("button", { name: "新增便利貼" }).click();
    await page.locator(".card-editor .tiptap").fill("離線文字");
    await page.keyboard.press("Escape");
    await visible(syncLight(page, "error").and(page.locator('[aria-label*="未儲存"]')));
    const dialog = nextDialog(page);
    // on a wide screen the way out is the ribbon, which asks the canvas first like its ← on a phone
    await page.getByRole("navigation", { name: "功能列" }).getByRole("link", { name: "白板", exact: true }).click();
    equal(await dialog, "confirm", "asks before leaving with unsaved changes");
    await visible(page.getByRole("button", { name: "新增白板" }));
    await page.unroute("**/api/spaces/*/elements");
    await eventually(() => texts(h, s), ["離線文字"], "saved after reconnecting", 40_000);
  }

  // 12. switching to another browser tab saves the text but keeps the editor open
  {
    const s = await createSpace(h, "切換分頁");
    await putElements(h, s, [card("sticky", "原文", { x: 0, y: 0 })]);
    const page = await open(h, s);
    const box = (await cardBox(page, "原文").boundingBox())!;
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForFunction(() => !!document.activeElement?.closest(".card-editor .tiptap"));
    await page.keyboard.type("加字");
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await eventually(() => texts(h, s), ["原文加字"], "text saved when the tab is hidden");
    equal(await page.locator(".card-editor .tiptap").count(), 1, "editor still open after hiding the tab");
  }

  // 13. coloring part of a card's text: select words, pick a color, and the color is saved, shown and kept
  {
    const space = await createSpace(h, "顏色");
    const st = card("sticky", "股票市場表現不佳\n導致人們認為房地產", { x: 0, y: 0 });
    await putElements(h, space, [st]);
    const page = await open(h, space);
    await visible(cardBox(page, "股票市場"));
    const textOf = async () => (await getElements(h, space)).find((e) => e.id === st.id)?.text;

    // a sticky note: the bar appears while editing, colors the selection and keeps the editor open; words on its
    // second line take another color in the same go
    await selectStart(page, "股票市場", 4);
    const bar = page.locator(".text-color-bar");
    await visible(bar);
    await bar.getByRole("button", { name: "文字顏色：紅" }).click();
    equal(await page.locator(".card-editor .tiptap").count(), 1, "still editing after picking a color");
    await visible(page.locator(".card-editor .tc-red", { hasText: "股票市場" }));
    await page.keyboard.press(TO_END);
    await page.keyboard.press("Home");
    for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowRight");
    await bar.getByRole("button", { name: "文字顏色：靛" }).click();
    await visible(page.locator(".card-editor .tc-indigo", { hasText: "導致人們" }));
    await page.keyboard.press("Escape");
    await eventually(textOf, "{{red|股票市場}}表現不佳\n{{indigo|導致人們}}認為房地產", "both colors saved");
    await gone(bar);

    // after a reload both show their colors
    await page.reload();
    await visible(page.locator(".card .tc-red", { hasText: "股票市場" }));
    await visible(page.locator(".card .tc-indigo", { hasText: "導致人們" }));

    // a note's paper: one of the colours, or white; its colored words stay
    const note = (await cardBox(page, "股票市場").first().boundingBox())!;
    await page.mouse.click(note.x + note.width / 2, note.y + note.height / 2);
    const paper = async () => ((await getElements(h, space)).find((e) => e.id === st.id)!.data as any).backgroundColor;
    await page.getByRole("button", { name: "便利貼顏色 綠" }).click();
    await eventually(paper, "#caffbf", "a green note saved");
    await page.getByRole("button", { name: "便利貼顏色 白色" }).click();
    await eventually(paper, "#ffffff", "a white note saved");
    await focusCanvas(page);
    await eventually(() => cardBox(page, "股票市場").first().evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(255, 255, 255)", "the note is white");
    await visible(page.locator(".card .tc-red", { hasText: "股票市場" }));
  }

  // 14. 文字底色 on a sticky note: the bar gives the selected words a background, saved, shown and taken off again
  {
    const space = await createSpace(h, "底色");
    const st = card("sticky", "股票市場表現不佳", { x: 0, y: 0 });
    await putElements(h, space, [st]);
    const page = await open(h, space);
    await visible(cardBox(page, "股票市場"));
    const textOf = async () => (await getElements(h, space)).find((e) => e.id === st.id)?.text;

    await selectStart(page, "股票市場", 4);
    const bar = page.locator(".text-color-bar");
    await visible(bar);
    await bar.getByRole("button", { name: "文字底色：黃" }).click();
    await visible(page.locator(".card-editor .tb-yellow", { hasText: "股票市場" }));
    await bar.getByRole("button", { name: "文字顏色：紅" }).click();
    await visible(page.locator(".card-editor .tb-yellow .tc-red", { hasText: "股票市場" }));
    if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/text-background-sticky.png` });
    await page.keyboard.press("Escape");
    await eventually(textOf, "=={yellow}{{red|股票市場}}==表現不佳", "the background saved");
    await page.reload();
    await visible(page.locator(".card .tb-yellow .tc-red", { hasText: "股票市場" }));

    await selectStart(page, "股票市場", 4);
    await page.locator(".text-color-bar").getByRole("button", { name: "無底色" }).click();
    await page.keyboard.press("Escape");
    await eventually(textOf, "{{red|股票市場}}表現不佳", "the background taken off");
  }
}
