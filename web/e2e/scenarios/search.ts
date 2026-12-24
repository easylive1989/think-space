import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, putElements } from "../fixtures";

const box = (page: Page) => page.getByRole("searchbox", { name: "搜尋", exact: true });
const resultNames = async (page: Page) =>
  (await page.locator(".hit .hit-head a").allInnerTexts()).sort();
async function search(page: Page, q: string) {
  await box(page).fill(q);
  await page.waitForFunction(() => !document.body.innerText.includes("搜尋中…"));
}

export async function run(h: Harness) {
  const A = await createSpace(h, "書 A");
  const c1 = card("sticky", "認知偏誤是什麼", { x: 0, y: 0 });
  const c2 = card("sticky", "偏見與系統一", { x: 400, y: 0 });
  const c3 = card("sticky", `看 [[${c1.id}|認知偏誤是什麼]] 的說明`, { x: 0, y: 400 });
  await putElements(h, A, [c1, c2, c3]);
  const S = await createSpace(h, "系統思考");

  const page = await h.newPage({ loggedIn: true });

  // 1. the ribbon's 搜尋 opens a floating box over the space list; a simplified query finds traditional text
  await page.goto(`${h.baseUrl}/spaces`);
  const ribbon = page.getByRole("navigation", { name: "功能列" });
  await ribbon.getByRole("button", { name: "搜尋" }).click();
  const dialog = page.getByRole("dialog", { name: "搜尋" });
  await box(page).fill("认知偏误");
  await visible(dialog.locator(".hit", { hasText: "認知偏誤是什麼" }));
  equal(await dialog.locator(".hit mark").first().innerText(), "認知偏誤", "highlighted text");
  equal(new URL(page.url()).pathname, "/spaces", "the box floats over the space list");
  await page.keyboard.press("Escape");
  await gone(dialog);
  // Enter opens the first result
  await page.keyboard.press("Control+k");
  equal(await box(page).inputValue(), "认知偏误", "the box remembers the last query");
  await visible(dialog.locator(".hit.active", { hasText: "認知偏誤是什麼" }));
  await page.keyboard.press("Enter");
  // a sticky note opens on the card page (2026-12-10), not on its board
  await page.waitForURL(`${h.baseUrl}/cards?card=${c1.id}`);
  await visible(page.locator(".wall-card.focused", { hasText: "認知偏誤是什麼" }));

  // 2. short queries and AND; 搜尋 has no page of its own: its old address opens the box over the home page
  await page.goto(`${h.baseUrl}/search`);
  await page.waitForURL(`${h.baseUrl}/inbox`);
  await visible(dialog);
  await search(page, "偏");
  await eventually(() => resultNames(page), ["偏見與系統一", "認知偏誤是什麼"], "results for 偏");
  await search(page, "偏 系統");
  await eventually(() => resultNames(page), ["偏見與系統一"], "results for 偏 系統");

  // 3. relations on a result lead to the mentioned card
  await search(page, "說明");
  const hit = page.locator(".hit", { hasText: "說明" });
  await visible(hit.getByText("提到："));
  await hit.locator(".hit-relations").getByRole("link", { name: "認知偏誤是什麼" }).click();
  await page.waitForURL(`${h.baseUrl}/cards?card=${c1.id}`);
  await visible(page.locator(".wall-card.focused", { hasText: "認知偏誤是什麼" }));

  // 4. a link to a search opens the box with its words, and searches them (a result opening its card: #1, #3)
  await page.goto(`${h.baseUrl}/search?q=${encodeURIComponent("偏見")}`);
  await page.waitForURL(`${h.baseUrl}/inbox`);
  equal(await box(page).inputValue(), "偏見", "the box shows the search linked to");
  await visible(dialog.locator(".hit", { hasText: "偏見與系統一" }));

  // 5. space names, from the box opened over the cards page
  await page.goto(`${h.baseUrl}/cards`);
  await ribbon.getByRole("button", { name: "搜尋" }).click();
  await search(page, "系統思考");
  await page.locator("section", { has: page.getByRole("heading", { name: "白板", exact: true }) }).getByRole("link", { name: "系統思考" }).click();
  await page.waitForURL(`${h.baseUrl}/s/${S}`);

  // 6. the canvas toolbar opens the box over the canvas: a card here is brought into view, another space opens
  await page.goto(`${h.baseUrl}/s/${A}`);
  await visible(page.locator(".card", { hasText: "偏見與系統一" }));
  const canvasSearch = page.locator(".canvas-page").getByRole("button", { name: "搜尋", exact: true });
  await canvasSearch.click();
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "搜尋");
  await box(page).fill("偏見");
  await dialog.locator(".hit .hit-head").getByRole("link", { name: "偏見與系統一" }).click();
  await gone(dialog);
  await visible(page.locator(".canvas-page.ts-card-selected"));
  equal(new URL(page.url()).pathname, `/s/${A}`, "stays on the canvas");
  // the ribbon's 搜尋 opens the same box, the canvas's own
  await ribbon.getByRole("button", { name: "搜尋" }).click();
  await box(page).fill("系統思考");
  await dialog.locator("section", { has: page.getByRole("heading", { name: "白板", exact: true }) }).getByRole("link", { name: "系統思考" }).click();
  await page.waitForURL(`${h.baseUrl}/s/${S}`);

  // 7. a phone: the header's 搜尋 (the tab bar's until 2026-12-12) opens the same box over the page, near the top and
  // nearly the whole width
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/cards`);
  await phone.locator(".site-header").getByRole("button", { name: "搜尋" }).click();
  const phoneDialog = phone.getByRole("dialog", { name: "搜尋" });
  await visible(phoneDialog);
  equal(new URL(phone.url()).pathname, "/cards", "the box floats over the page");
  const at = (await phoneDialog.boundingBox())!;
  equal(at.y <= 16 && at.width >= 355, true, `the box hangs from the top, nearly the whole width (${JSON.stringify(at)})`);
  await box(phone).fill("偏見");
  await visible(phoneDialog.locator(".hit", { hasText: "偏見與系統一" }));
  // no page scrolls sideways under it
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "nothing wider than the screen");
  // no Esc key on a phone: the close button says 取消
  await phoneDialog.getByRole("button", { name: "關閉搜尋" }).click();
  await gone(phoneDialog);
  await phone.close();
}
