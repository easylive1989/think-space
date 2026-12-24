import type { Harness } from "../harness";
import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, embed, getElements, putElements } from "../fixtures";

const SHOTS = process.env.E2E_SHOTS;

export async function run(h: Harness) {
  const A = await createSpace(h, "書 A");
  const B = await createSpace(h, "書 B");
  const note = card("sticky", "系統一快速直覺", { x: 0, y: 0 });
  const shared = card("sticky", "兩個白板都有的想法", { x: 300, y: 0 });
  await putElements(h, A, [note, shared, embed("https://example.org/review", "書評", { x: 0, y: 400 })]);
  await putElements(h, B, [card("sticky", "B 的卡", { x: 0, y: 0 })]);
  const placed = await h.api(`/api/spaces/${B}/cards`, { method: "POST", body: JSON.stringify({ from: shared.id }) });
  equal(placed.status, 200, "shared into B");
  const loose = await h.api("/api/highlights", { method: "POST", body: JSON.stringify({ quote: "還沒放進白板的一段話", source: "紙本書" }) });
  equal(loose.status, 201, "highlight made");

  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/`);
  // 1. 卡片 is on the ribbon, after Space
  await page.locator(".app-ribbon").getByRole("link", { name: "卡片" }).click();
  await eventually(async () => new URL(page.url()).pathname, "/cards", "the card wall opens");
  const wall = page.getByRole("list", { name: "卡片" });
  await visible(wall);
  // every card once, the shared one too, the highlight in no space among them
  await visible(wall.locator(".wall-card", { hasText: "還沒放進白板的一段話" }));
  equal(await wall.locator(".wall-card").count(), 4, "cards on the wall");
  // embeds are not cards (2026-12-10): not on the wall, and no filter for them; an old address shows every card
  equal(await wall.locator(".wall-card", { hasText: "書評" }).count(), 0, "no embed on the wall");
  equal(await page.getByRole("radiogroup", { name: "種類" }).getByRole("radio").allInnerTexts(), ["全部", "便利貼", "畫線卡"], "no 嵌入 filter");
  await page.goto(`${h.baseUrl}/cards?kind=embed`);
  await eventually(() => wall.locator(".wall-card").count(), 4, "an old ?kind=embed shows every card");
  equal(await page.getByRole("radio", { name: "全部" }).getAttribute("aria-checked"), "true", "全部 is picked");
  const both = wall.locator(".wall-card", { hasText: "兩個白板都有的想法" });
  equal((await both.locator(".wall-card-foot a").allInnerTexts()).sort(), ["書 A", "書 B"], "a shared card's spaces");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/cards-desktop.png` });

  // 2. narrowed to 畫線卡, in the address
  await page.getByRole("radio", { name: "畫線卡" }).click();
  await eventually(async () => new URL(page.url()).search, "?kind=quote", "filter in the address");
  // no 畫線卡 was placed, and a highlight in no space is not one
  await visible(page.getByText("沒有符合的卡片"));
  await page.getByRole("radio", { name: "全部" }).click();
  await eventually(() => wall.locator(".wall-card").count(), 4, "every card again");

  // 3. a card opens on its canvas
  await wall.locator(".wall-card", { hasText: "系統一快速直覺" }).locator(".wall-card-face").click();
  await eventually(async () => new URL(page.url()).pathname, `/s/${A}`, "opened in its space");
  await visible(page.locator(".card", { hasText: "系統一快速直覺" }));

  // 4. a phone: the tab bar leads there too
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/cards`);
  await visible(phone.getByRole("list", { name: "卡片" }).locator(".wall-card", { hasText: "B 的卡" }));
  equal(await phone.locator(".app-tabs a[aria-current=page]").innerText(), "卡片", "卡片 tab is current");
  const width = await phone.evaluate(() => document.documentElement.scrollWidth);
  equal(width <= 375, true, `no sideways scrolling on a phone (${width}px)`);
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/cards-phone.png` });

  await editing(h, page, phone, { A, B, note, shared });
  await searching(h, page, A);
}

/** 卡片頁的搜尋 (2026-11-26): the wall narrowed to what the words are in, by the server, with the kind and the space */
async function searching(h: Harness, page: Page, A: string) {
  const C = await createSpace(h, "搜尋用");
  // the oldest of them, then more than a page of newer ones
  await putElements(h, C, [card("sticky", "最早的冷門想法", { x: 0, y: 0 })]);
  await putElements(h, C, [
    card("sticky", `專注與心流，見 [[${A}|書 A]] 的{{red|紅字}}`, { x: 0, y: 300 }),
    embed("https://example.org/deep-work", "深度工作", { x: 300, y: 300 }),
    ...Array.from({ length: 65 }, (_, i) => card("sticky", `填充的卡 ${i}`, { x: 600 + (i % 10) * 250, y: Math.floor(i / 10) * 250 })),
  ]);
  const article = await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "注意力經濟", body: "注意力是稀缺的資源。" }) })).json();
  const drawn = await (await h.api("/api/highlights", { method: "POST", body: JSON.stringify({
    quote: "注意力是稀缺的資源", doc: { kind: "article", id: article.id }, locator: { kind: "article", start: 0, prefix: "", suffix: "。" },
  }) })).json();
  equal((await h.api(`/api/spaces/${C}/highlights`, { method: "POST", body: JSON.stringify({ highlightId: drawn.highlight.id }) })).status, 200, "a 畫線卡 in C");

  await page.goto(`${h.baseUrl}/cards`);
  const wall = page.getByRole("list", { name: "卡片" });
  await visible(wall);
  const box = page.getByRole("searchbox", { name: "搜尋卡片" });
  const shown = async () => (await wall.locator(".wall-card .wall-card-face").allInnerTexts()).map((t) => t.split("\n")[0]!.trim());

  // 14. typing narrows the wall: a sticky's words, a 畫線卡's quote and its article's title; never an embed
  await box.fill("心流");
  await eventually(async () => new URL(page.url()).searchParams.get("q"), "心流", "the search in the address");
  await eventually(shown, ["專注與心流，見 書 A 的紅字"], "a sticky by its words");
  await box.fill("深度");
  await visible(page.getByText("找不到符合「深度」的卡片"));
  await box.fill("注意力經濟");
  await eventually(() => wall.locator(".wall-card").count(), 1, "a 畫線卡 by its article's title");
  await visible(wall.locator(".wall-card", { hasText: "注意力是稀缺的資源" }));
  await page.reload();
  equal(await box.inputValue(), "注意力經濟", "the search stays after a reload");
  await visible(wall.locator(".wall-card", { hasText: "注意力是稀缺的資源" }));
  equal(await wall.locator(".wall-card").count(), 1, "still narrowed");

  // 15. with the kinds and the spaces: the search is kept as they change
  await box.fill("注意力");
  await eventually(() => wall.locator(".wall-card").count(), 1, "注意力");
  await page.getByRole("radio", { name: "便利貼" }).click();
  await eventually(async () => new URL(page.url()).searchParams.get("q"), "注意力", "kept when the kind changes");
  await visible(page.getByText("找不到符合「注意力」的卡片"));
  await page.getByRole("radio", { name: "畫線卡" }).click();
  await visible(wall.locator(".wall-card", { hasText: "注意力是稀缺的資源" }));
  await page.getByRole("combobox", { name: "白板" }).selectOption({ label: "書 A" });
  await eventually(async () => new URL(page.url()).searchParams.get("q"), "注意力", "kept when the space changes");
  await visible(page.getByText("找不到符合「注意力」的卡片"));
  await page.getByRole("combobox", { name: "白板" }).selectOption({ label: "搜尋用" });
  await visible(wall.locator(".wall-card", { hasText: "注意力是稀缺的資源" }));
  await page.getByRole("radio", { name: "全部" }).click();

  // 16. a card older than the first page is found
  await page.goto(`${h.baseUrl}/cards`);
  await visible(wall);
  equal(await wall.locator(".wall-card", { hasText: "最早的冷門想法" }).count(), 0, "not on the first page");
  await box.fill("冷門");
  await eventually(shown, ["最早的冷門想法"], "found though it was not loaded");

  // 17. nothing found says so; Esc empties the box and every card is back
  await box.fill("沒有這種字");
  await visible(page.getByText("找不到符合「沒有這種字」的卡片"));
  await box.press("Escape");
  equal(await box.inputValue(), "", "Esc empties the search");
  await eventually(async () => new URL(page.url()).searchParams.has("q"), false, "the address without a search");
  await eventually(() => wall.locator(".wall-card").count(), 60, "the first page again");

  // 18. what shows, not the marks: a mention's id and a colour's name are not found
  await box.fill(A);
  await visible(page.getByText(`找不到符合「${A}」的卡片`));
  await box.fill("red");
  await visible(page.getByText("找不到符合「red」的卡片"));
  await box.fill("紅字 書 A");
  await eventually(shown, ["專注與心流，見 書 A 的紅字"], "a mention's name and a coloured word are");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/cards-search.png` });
}

/** the ⋯ of the card on the wall that says this */
async function openMenu(page: Page, text: string, item: string) {
  const wall = page.getByRole("list", { name: "卡片" });
  await wall.locator(".wall-card", { hasText: text }).getByRole("button", { name: / 的選單$/ }).click();
  await page.getByRole("menuitem", { name: item }).click();
}
const dataOf = (e: { data: unknown } | undefined) => (e?.data ?? {}) as { backgroundColor?: string; customData?: { title?: string; color?: string } };

/** 卡片頁的編輯與刪除 (2026-11-24): every card is changed and deleted from its ⋯; a highlight only here */
async function editing(h: Harness, page: Page, phone: Page, s: { A: string; B: string; note: { id: string }; shared: { id: string } }) {
  const { A, B } = s;
  const textOf = async (space: string, id: string) => (await getElements(h, space)).find((e) => e.id === id);
  await page.goto(`${h.baseUrl}/cards`);
  const wall = page.getByRole("list", { name: "卡片" });
  await visible(wall);

  // 5. a sticky's text and colour; the space open elsewhere is told it changed
  const canvas = await h.newPage({ loggedIn: true });
  await canvas.goto(`${h.baseUrl}/s/${A}`);
  await canvas.locator(".excalidraw").waitFor();
  await openMenu(page, "系統一快速直覺", "編輯便利貼…");
  const dialog = page.getByRole("dialog", { name: "編輯便利貼" });
  await visible(dialog);
  const editor = dialog.locator(".wall-edit-face .tiptap");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("系統一很快也常出錯");
  await dialog.getByRole("radio", { name: "底色 藍" }).click();
  await dialog.getByRole("button", { name: "儲存" }).click();
  await gone(dialog);
  await visible(wall.locator(".wall-card", { hasText: "系統一很快也常出錯" }));
  const edited = await textOf(A, s.note.id);
  equal({ text: edited?.text, color: dataOf(edited).backgroundColor }, { text: "系統一很快也常出錯", color: "#a0c4ff" }, "the sticky as saved");
  await eventually(() => canvas.getByText("這個白板有新的變更").count(), 1, "the open space is told it changed", 30_000);
  await canvas.close();

  // 6. a shared card: every space's copy changes
  await openMenu(page, "兩個白板都有的想法", "編輯便利貼…");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("兩個白板一起改");
  await visible(dialog.getByText(/共用在 2 個白板/));
  await dialog.getByRole("button", { name: "儲存" }).click();
  await gone(dialog);
  for (const space of [A, B]) {
    await eventually(async () => (await getElements(h, space)).some((e) => e.text === "兩個白板一起改"), true, `the copy in ${space === A ? "A" : "B"}`);
  }

  // 8. a change made elsewhere meanwhile is not written over: the card as it is now comes into the dialog
  await openMenu(page, "系統一很快也常出錯", "編輯便利貼…");
  await visible(dialog);
  const now = (await textOf(A, s.note.id))!;
  equal((await h.api(`/api/cards/${s.note.id}`, { method: "PATCH", body: JSON.stringify({ base: now.version, text: "別處改的" }) })).status, 200, "changed elsewhere");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("我在卡片頁改的");
  await dialog.getByRole("button", { name: "儲存" }).click();
  await visible(dialog.getByRole("alert").filter({ hasText: "剛在別的地方改過" }));
  await visible(editor.getByText("別處改的"));
  equal((await textOf(A, s.note.id))?.text, "別處改的", "nothing written over it");
  await dialog.getByRole("button", { name: "取消" }).click();
  await gone(dialog);

  // 9. deleting a shared card takes it out of every space
  await openMenu(page, "兩個白板一起改", "刪除…");
  const ask = page.getByRole("dialog", { name: "要刪除這張便利貼嗎？" });
  await visible(ask.getByText(/共用在 2 個白板/));
  await ask.getByRole("button", { name: "刪除" }).click();
  await gone(ask);
  await gone(wall.locator(".wall-card", { hasText: "兩個白板一起改" }));
  for (const space of [A, B]) {
    equal((await getElements(h, space)).some((e) => e.text === "兩個白板一起改" && !(e as { deleted?: boolean }).deleted), false, "gone from its spaces");
  }
  await page.reload();
  await visible(wall);
  equal(await wall.locator(".wall-card", { hasText: "兩個白板一起改" }).count(), 0, "not on the wall again");

  // 10. a highlight typed in by hand, with a card in B: its words and source change, and so does its card
  const typed = await (await h.api("/api/highlights", { method: "POST", body: JSON.stringify({ quote: "手打的一段", source: "紙本 p.1" }) })).json();
  equal((await h.api(`/api/spaces/${B}/highlights`, { method: "POST", body: JSON.stringify({ highlightId: typed.highlight.id }) })).status, 200, "put into B");
  await page.reload();
  await openMenu(page, "手打的一段", "編輯畫線…");
  const hl = page.getByRole("dialog", { name: "編輯畫線" });
  await hl.getByRole("textbox", { name: "引文" }).fill("手打的一段，改過");
  await hl.getByRole("textbox", { name: "出處" }).fill("紙本 p.2");
  await hl.getByRole("button", { name: "儲存" }).click();
  await gone(hl);
  await visible(wall.locator(".wall-card", { hasText: "手打的一段，改過" }));
  await eventually(async () => (await getElements(h, B)).find((e) => e.kind === "quote")?.text, "手打的一段，改過\n\n— 紙本 p.2", "its card in B");

  // 11. one made in a reader: its colour alone
  const article = await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "一篇", body: "讀到的一句話在這裡。" }) })).json();
  const drawn = await h.api("/api/highlights", { method: "POST", body: JSON.stringify({
    quote: "讀到的一句話", doc: { kind: "article", id: article.id }, locator: { kind: "article", start: 0, prefix: "", suffix: "在這裡。" },
  }) });
  equal(drawn.status, 201, "a highlight drawn in an article");
  await page.reload();
  await openMenu(page, "讀到的一句話", "編輯畫線…");
  await visible(hl.getByText(/只能改顏色/));
  equal(await hl.getByRole("textbox", { name: "引文" }).isDisabled(), true, "its words are the article's");
  await hl.getByRole("radiogroup", { name: "畫線顏色" }).getByRole("radio", { name: "藍" }).click();
  await hl.getByRole("button", { name: "儲存" }).click();
  await gone(hl);
  await visible(wall.locator(".wall-card .card.quote.hl-blue", { hasText: "讀到的一句話" }));

  // 12. a highlight in no space, and one with a card: deleted as the highlight, its card with it
  await openMenu(page, "還沒放進白板的一段話", "刪除…");
  const askHl = page.getByRole("dialog", { name: "要刪除這段畫線嗎？" });
  await visible(askHl.getByText(/沒有放進任何白板/));
  await askHl.getByRole("button", { name: "刪除" }).click();
  await gone(wall.locator(".wall-card", { hasText: "還沒放進白板的一段話" }));
  await openMenu(page, "手打的一段，改過", "刪除…");
  await visible(askHl.getByText(/1 個白板（「書 B」）/));
  await askHl.getByRole("button", { name: "刪除" }).click();
  await gone(wall.locator(".wall-card", { hasText: "手打的一段，改過" }));
  await eventually(async () => (await getElements(h, B)).filter((e) => e.kind === "quote").length, 0, "its card gone from B");
  const left = (await (await h.api("/api/highlights")).json()) as { highlight: { quote: string } }[];
  equal(left.map((i) => i.highlight.quote).filter((q) => q.startsWith("手打") || q.startsWith("還沒")), [], "the highlights deleted");

  // 13. a phone: the ⋯ is there to tap, its dialog fits the screen
  await phone.goto(`${h.baseUrl}/cards`);
  const phoneWall = phone.getByRole("list", { name: "卡片" });
  await phoneWall.locator(".wall-card", { hasText: "B 的卡" }).getByRole("button", { name: / 的選單$/ }).click();
  await phone.getByRole("menuitem", { name: "編輯便利貼…" }).click();
  const phoneDialog = phone.getByRole("dialog", { name: "編輯便利貼" });
  await visible(phoneDialog);
  const box = (await phoneDialog.boundingBox())!;
  equal(box.x >= 0 && box.x + box.width <= 375, true, `the dialog fits a phone (${box.x}, ${box.width})`);
  await phoneDialog.getByRole("radio", { name: "白色" }).click();
  await phoneDialog.getByRole("button", { name: "儲存" }).click();
  await gone(phoneDialog);
  await eventually(async () => dataOf((await getElements(h, B)).find((e) => e.text === "B 的卡")).backgroundColor, "#ffffff", "saved from a phone");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/cards-editing.png` });
}
