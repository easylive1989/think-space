import type { Page } from "playwright-core";
import type { ElementRecord } from "@think/shared";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, getElements, putElements } from "../fixtures";
import { SELECT_TO_LINE_START, TO_END } from "../keys";

const SHOTS = process.env.E2E_SHOTS;

const cardBox = (page: Page, text: string) => page.locator(".card", { hasText: text });
const titleOf = (e: ElementRecord | undefined) => (e?.data as { customData?: { title?: string } } | undefined)?.customData?.title;
async function open(page: Page, h: Harness, spaceId: string) {
  await page.goto(`${h.baseUrl}/s/${spaceId}`);
  await page.locator(".excalidraw").waitFor();
}
async function dblclickCard(page: Page, text: string) {
  const b = (await cardBox(page, text).boundingBox())!;
  await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2);
  await visible(page.locator(".card-editor .tiptap"));
  await page.waitForFunction(() => !!document.activeElement?.closest(".tiptap"), undefined, { timeout: 5000 });
}

/**
 * 便利貼的標題 (2026-12-10): a sticky note has a title of its own, bold above its text; a mention of it shows only the
 * title (its first line without one); search, the [[ menu, shared copies and the card wall all know it.
 */
export async function run(h: Harness) {
  const A = await createSpace(h, "習慣");
  const B = await createSpace(h, "讀書會");
  const idea = card("sticky", "小改變每天累積，一年後差距是 37 倍", { x: 0, y: 0 });
  const plain = card("sticky", "讀《原子習慣》時想到：習慣是身分認同的投票\n第二行", { x: 320, y: 0 });
  await putElements(h, A, [idea, plain]);
  // the idea is shared with B before it has a title: its title follows to B's copy
  const placed = await (await h.api(`/api/spaces/${B}/cards`, { method: "POST", body: JSON.stringify({ from: idea.id }) })).json();
  const inB = placed.element.id as string;
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const stored = (space: string, id: string) => getElements(h, space).then((all) => all.find((e) => e.id === id));

  const page = await h.newPage({ loggedIn: true });

  // 1. a title typed on the canvas, in its own line above the text; Enter goes on to the text
  await open(page, h, A);
  await visible(cardBox(page, "小改變每天累積"));
  // 2. a note without a title has no title line, as before
  equal(await page.locator(".card .card-title").count(), 0, "no title line on notes without one");
  await dblclickCard(page, "小改變每天累積");
  const titleBox = page.locator(".card-editor").getByRole("textbox", { name: "標題" });
  await visible(titleBox);
  equal(await titleBox.getAttribute("placeholder"), "標題（可以留白）", "the title line's hint");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/card-title-editing.png` });
  await titleBox.click();
  await page.keyboard.type("複利效應");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !!document.activeElement?.closest(".tiptap"), undefined, { timeout: 5000 });
  await page.keyboard.press(TO_END);
  await page.keyboard.type("。");
  await page.keyboard.press("Escape");
  await eventually(async () => titleOf(await stored(A, idea.id)), "複利效應", "title saved");
  equal((await stored(A, idea.id))?.text, "小改變每天累積，一年後差距是 37 倍。", "text saved apart from the title");
  const shownTitle = cardBox(page, "小改變每天累積").locator(".card-title");
  equal(await shownTitle.innerText(), "複利效應", "title shown on the card");
  equal(await shownTitle.evaluate((el) => getComputedStyle(el).fontWeight), "700", "title is bold");
  if (SHOTS) await cardBox(page, "小改變每天累積").screenshot({ path: `${SHOTS}/card-title-card.png` });
  // 6. shared: B's copy has the title too
  await eventually(async () => titleOf(await stored(B, inB)), "複利效應", "the title in B's copy");
  // still there after reloading
  await page.reload();
  await page.locator(".excalidraw").waitFor();
  equal(await cardBox(page, "小改變每天累積").locator(".card-title").innerText(), "複利效應", "title after reload");

  // 3. undo takes the title back off, and that is saved too
  await dblclickCard(page, "讀《原子習慣》");
  await titleBox.click();
  await page.keyboard.type("暫時的標題");
  await page.keyboard.press("Escape");
  await eventually(async () => titleOf(await stored(A, plain.id)), "暫時的標題", "a second title saved");
  {
    const b = (await cardBox(page, "讀《原子習慣》").boundingBox())!;
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  }
  await page.keyboard.press("ControlOrMeta+z");
  await eventually(async () => titleOf(await stored(A, plain.id)), undefined, "undone title saved");
  equal(await cardBox(page, "讀《原子習慣》").locator(".card-title").count(), 0, "undone title gone from the card");

  // 4. the [[ menu in an article finds the note by its title, its text under it; the mention shows only the title
  const article = (await json("/api/articles", {
    method: "POST", body: JSON.stringify({ title: "讀書心得", body: `沒有標題的卡：[[${plain.id}|舊的名字]]` }),
  })).id as string;
  await page.goto(`${h.baseUrl}/read/${article}`);
  // 5. a note without a title is named by its first line
  const mentions = page.locator(".article-body a.mention");
  // (a mention in an article names the space the note is in after it)
  await eventually(() => mentions.first().innerText(), "讀《原子習慣》時想到：習慣是身分認同的投票 · 習慣", "untitled note named by its first line");
  await page.getByRole("button", { name: "編輯", exact: true }).click();
  const editor = page.locator(".article-body-editing .ProseMirror");
  // (the editor puts the caret at the start as it opens, and again as its mentions' names come: let them, then go to the end)
  await eventually(() => editor.evaluate((el) => el.contains(document.activeElement)), true, "the editor opened");
  await editor.locator("p").last().click();
  await page.keyboard.press(TO_END);
  // (and stays there: the editor may still move the caret as it settles)
  const atEnd = () => editor.evaluate((el) => {
    // (TipTap hangs its editor on the element it edits)
    const ed = (el as unknown as { editor?: { state: { selection: { to: number }; doc: { content: { size: number } } } } }).editor;
    return !!ed && ed.state.selection.to >= ed.state.doc.content.size - 1;
  });
  await eventually(async () => {
    await page.keyboard.press(TO_END);
    await page.waitForTimeout(300);
    return atEnd();
  }, true, "the caret at the end of the article");
  await page.keyboard.press("Enter");
  await page.keyboard.type("最有感的是[[複利");
  const item = page.locator(".mention-menu-item", { hasText: "複利效應" });
  await visible(item);
  equal(await item.locator(".mention-menu-quote").innerText(), "小改變每天累積，一年後差距是 37 倍。", "the start of its text under the title");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/card-title-mention-menu.png` });
  await item.click();
  await gone(page.locator(".mention-menu"));
  // (under load, wait until the editor shows the mention before saving)
  await eventually(async () => (await editor.innerText()).includes("最有感的是複利效應"), true, "the mention in the editor");
  await page.getByRole("button", { name: "完成" }).click();
  // (the copy offered may be either space's: both are the same card)
  { const shape = /^沒有標題的卡：\[\[[\w-]+\\?\|舊的名字\]\]\n\n最有感的是\[\[[\w-]+\\?\|複利效應\]\] ?$/; let last = ""; await eventually(async () => shape.test((last = (await json(`/api/articles/${article}`)).body)), true, "mention saved").catch((e) => { throw new Error(`${e.message}; body: ${JSON.stringify(last)}`); }); }
  // (each named with the space its copy is in after it)
  const names = async () => (await mentions.allInnerTexts()).map((t) => t.replace(/ · (習慣|讀書會)$/, ""));
  await eventually(names, ["讀《原子習慣》時想到：習慣是身分認同的投票", "複利效應"], "mentions as shown");

  // 5b. giving the untitled note a title renames the mention already written
  const wall = await json(`/api/cards/${plain.id}`);
  equal((await h.api(`/api/cards/${plain.id}`, { method: "PATCH", body: JSON.stringify({ base: wall.version, title: "身分認同" }) })).status, 200, "title given from the API");
  await page.reload();
  await eventually(names, ["身分認同", "複利效應"], "mentions follow the new title");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/card-title-article.png` });

  // 7. search finds the note by its title
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "搜尋" });
  await page.getByRole("searchbox", { name: "搜尋", exact: true }).fill("身分認同");
  await visible(dialog.locator(".hit", { hasText: "身分認同" }));
  await page.keyboard.press("Escape");
  await gone(dialog);

  // 8. the card wall shows the title, finds by it, and edits it
  await page.goto(`${h.baseUrl}/cards`);
  const list = page.getByRole("list", { name: "卡片" });
  const face = list.locator(".wall-card", { hasText: "小改變每天累積" });
  await visible(face);
  equal(await face.locator(".card-title").innerText(), "複利效應", "title on the wall");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/card-title-wall.png` });
  await page.getByRole("searchbox", { name: "搜尋卡片" }).fill("複利效應");
  await eventually(() => list.locator(".wall-card").count(), 1, "the wall found by title");
  await face.getByRole("button", { name: / 的選單$/ }).click();
  await page.getByRole("menuitem", { name: "編輯便利貼…" }).click();
  const edit = page.getByRole("dialog", { name: "編輯便利貼" });
  const field = edit.getByRole("textbox", { name: "標題（可以留白）" });
  equal(await field.inputValue(), "複利效應", "the title in the dialog");
  await field.fill("複利的力量");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/card-title-wall-edit.png` });
  await edit.getByRole("button", { name: "儲存" }).click();
  await gone(edit);
  await eventually(async () => titleOf(await stored(A, idea.id)), "複利的力量", "title changed from the wall");

  // 9. text changed after going to the title field is saved too (2026-12-15: it went back to the text at the first
  // click out of the editor, the title field included)
  const second = list.locator(".wall-card", { hasText: "身分認同的投票" });
  await page.getByRole("searchbox", { name: "搜尋卡片" }).fill("");
  await visible(second);
  await second.getByRole("button", { name: / 的選單$/ }).click();
  await page.getByRole("menuitem", { name: "編輯便利貼…" }).click();
  await visible(edit.locator(".tiptap"));
  await edit.locator(".tiptap").click();
  await page.keyboard.press(TO_END);
  await page.keyboard.type("。");
  await edit.getByRole("textbox", { name: "標題（可以留白）" }).click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("投票");
  await edit.locator(".tiptap").click();
  // its last line taken out: the words, then the line itself
  await page.keyboard.press(TO_END);
  await page.keyboard.press(SELECT_TO_LINE_START);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await edit.getByRole("button", { name: "儲存" }).click();
  await gone(edit);
  await eventually(async () => titleOf(await stored(A, plain.id)), "投票", "title from the wall");
  equal((await stored(A, plain.id))?.text, "讀《原子習慣》時想到：習慣是身分認同的投票", "the text as it was when saved");
  await page.close();
}
