import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { arrowBetween, card, createSpace, getElements, putElements } from "../fixtures";

/** text matches anywhere, a RegExp can anchor to the card's first line (other cards may mention it) */
const cardBox = (page: Page, text: string | RegExp) => page.locator(".card", { hasText: text });
async function centerOf(page: Page, text: string | RegExp) {
  const box = (await cardBox(page, text).first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function open(h: Harness, spaceId: string, loggedIn = true) {
  const page = await h.newPage({ loggedIn });
  await page.goto(`${h.baseUrl}/s/${spaceId}`);
  return page;
}
const textOf = async (h: Harness, spaceId: string, id: string) => (await getElements(h, spaceId)).find((e) => e.id === id)?.text;
const focused = (page: Page, sel: string) =>
  page.waitForFunction((s) => !!document.activeElement?.closest(s), sel, { timeout: 5000 });
const menuItem = (page: Page, text: string) => page.locator(".mention-menu-item", { hasText: text });

export async function run(h: Harness) {
  const B = await createSpace(h, "書 B");
  const target = card("sticky", "認知偏誤是什麼", { x: 0, y: 0 });
  await putElements(h, B, [target]);

  // 1. the [[ menu in a sticky note inserts a mention to another space: picked with Enter, then with the mouse
  {
    const A = await createSpace(h, "書 A");
    const byKey = card("sticky", "筆記", { x: 0, y: 0 });
    const byMouse = card("sticky", "原文", { x: 400, y: 0 });
    await putElements(h, A, [byKey, byMouse]);
    const page = await open(h, A);
    let c = await centerOf(page, "筆記");
    await page.mouse.dblclick(c.x, c.y);
    await focused(page, ".card-editor .tiptap");
    await page.keyboard.press("End");
    await page.keyboard.type(" [[認知");
    await visible(menuItem(page, "認知偏誤是什麼"));
    await visible(menuItem(page, "書 B"));
    await page.keyboard.press("Enter");
    await gone(page.locator(".mention-menu"));
    await page.mouse.click(1380, 860);
    await eventually(async () => (await textOf(h, A, byKey.id))?.includes(`[[${target.id}|認知偏誤是什麼]]`), true, "mention picked with Enter saved");

    c = await centerOf(page, "原文");
    await page.mouse.dblclick(c.x, c.y);
    await focused(page, ".card-editor .tiptap");
    await page.keyboard.type(" [[認知");
    await menuItem(page, "認知偏誤是什麼").filter({ hasText: "書 B" }).click();
    await page.keyboard.press("Escape");
    await eventually(() => textOf(h, A, byMouse.id), `原文 [[${target.id}|認知偏誤是什麼]] `, "mention picked with the mouse saved");
  }

  // 2–4. live labels, deletion, restore, and jumping to another space
  {
    const renamed = card("sticky", "舊名", { x: 400, y: 0 });
    await putElements(h, B, [renamed]);
    const A = await createSpace(h, "書 A3");
    const st = card("sticky", `看 [[${renamed.id}|舊名]]`, { x: 0, y: 0 });
    await putElements(h, A, [st]);
    await putElements(h, B, [{ ...renamed, text: "新的名稱" }]);

    const page = await open(h, A);
    await visible(page.getByText("新的名稱 · 書 B"));
    equal(await textOf(h, A, st.id), `看 [[${renamed.id}|舊名]]`, "stored text untouched");

    await h.api(`/api/spaces/${B}/elements`, { method: "PUT", body: JSON.stringify({ upserts: [], deletes: [renamed.id] }) });
    await page.reload();
    await visible(page.getByText("已刪除的內容"));
    await putElements(h, B, [{ ...renamed, text: "新的名稱" }]);
    await page.reload();
    await visible(page.getByText("新的名稱 · 書 B"));

    // one click on the mention link, without activating the card first: a sticky note opens on the card page
    await page.getByText("新的名稱 · 書 B").click();
    await page.waitForURL(`${h.baseUrl}/cards?card=${renamed.id}`);
    await visible(page.locator(".wall-card.focused", { hasText: "新的名稱" }));
  }

  // 5. relations panel: mentions, mentioned by, arrows
  {
    const A = await createSpace(h, "書 A6");
    const y = card("sticky", "乙卡", { x: 0, y: 400 });
    const w = card("sticky", "丁卡", { x: 500, y: 0 });
    const x = card("sticky", `甲卡\n提到 [[${y.id}|乙卡]]`, { x: 0, y: 0 });
    const z = card("sticky", `丙卡\n提到 [[${x.id}|甲卡]]`, { x: 500, y: 400 });
    const ar = arrowBetween(x, w);
    await putElements(h, A, [x, y, z, w, ar]);
    const page = await open(h, A);
    const c = await centerOf(page, /^甲卡/);
    // a blank corner: the middle holds the mention link, which would jump instead of selecting
    await page.mouse.click(c.x + 60, c.y + 60);
    await page.getByRole("button", { name: "關聯" }).click();
    const panel = page.getByRole("complementary", { name: "資訊" });
    equal(await panel.getByRole("tab", { name: "這張卡" }).getAttribute("aria-selected"), "true", "關聯 opens the card's tab");
    // each section says how many; anchored: 提到 is part of 被提到
    const group = (title: string) => panel.locator("section", { has: page.getByRole("heading", { name: new RegExp(`^${title} \\d+$`) }) });
    await visible(group("提到").getByText("乙卡"));
    equal(await panel.getByRole("heading", { level: 3 }).allInnerTexts(), ["被提到 1", "提到 1", "箭頭 1", "共用 0"], "sections and counts");
    await visible(group("被提到").getByText("丙卡"));
    await visible(group("箭頭").getByText("丁卡"));
    await group("箭頭").getByText("丁卡").click();
    await visible(group("箭頭").getByText("甲卡"));
    // 資訊, with a card selected (丁卡, just opened), opens at that card
    await panel.getByRole("button", { name: "關閉" }).click();
    await gone(panel);
    await page.getByRole("button", { name: "資訊" }).click();
    equal(await panel.getByRole("tab", { name: "這張卡" }).getAttribute("aria-selected"), "true", "資訊 with a card selected");
    await visible(group("箭頭").getByText("甲卡"));
  }

  // 6. mentioning a whole space: pick it, open it, and find the card again from 被提到
  {
    const A = await createSpace(h, "書 A9");
    const st = card("sticky", "延伸閱讀", { x: 0, y: 0 });
    await putElements(h, A, [st]);
    const page = await open(h, A);
    const c = await centerOf(page, "延伸閱讀");
    await page.mouse.dblclick(c.x, c.y);
    await focused(page, ".card-editor .tiptap");
    await page.keyboard.type(" [[書 B");
    await menuItem(page, "白板").click();
    await page.keyboard.press("Escape");
    await eventually(() => textOf(h, A, st.id), `延伸閱讀 [[${B}|書 B]] `, "space mention saved");

    await page.locator("a.mention-space", { hasText: "書 B" }).click();
    await page.waitForURL(`${h.baseUrl}/s/${B}`);
    await visible(cardBox(page, "認知偏誤是什麼"));
    // nothing selected: 資訊 opens at the whole space
    await page.getByRole("button", { name: "資訊" }).click();
    const panel = page.getByRole("complementary", { name: "資訊" });
    equal(await panel.getByRole("tab", { name: "這個白板" }).getAttribute("aria-selected"), "true", "資訊 opens the space's tab");
    await visible(panel.getByText("延伸閱讀"));
    // a sticky note on another board opens on the card page
    await panel.getByText("延伸閱讀").click();
    await page.waitForURL(`${h.baseUrl}/cards?card=${st.id}`);
    await visible(page.locator(".wall-card.focused", { hasText: "延伸閱讀" }));
  }

  // 7. Escape closes the menu but keeps editing and the typed text
  {
    const A = await createSpace(h, "書 A8");
    const st = card("sticky", "原文", { x: 0, y: 0 });
    await putElements(h, A, [st]);
    const page = await open(h, A);
    const c = await centerOf(page, "原文");
    await page.mouse.dblclick(c.x, c.y);
    await focused(page, ".card-editor .tiptap");
    await page.keyboard.type("[[認");
    await visible(page.locator(".mention-menu"));
    await page.keyboard.press("Escape");
    await gone(page.locator(".mention-menu"));
    equal(await page.locator(".card-editor .tiptap").count(), 1, "still editing");
    equal(await page.locator(".card-editor .tiptap").innerText(), "原文[[認", "typed text kept");
  }
}
