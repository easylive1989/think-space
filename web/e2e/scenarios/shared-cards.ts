import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, gone, nextDialog, visible } from "../assert";
import { card, createSpace, getElements, putElements, syncLight } from "../fixtures";

const cardBox = (page: Page, text: string) => page.locator(".card", { hasText: text });
const badge = (page: Page) => page.locator(".shared-badge");
const box = (page: Page) => page.getByRole("searchbox", { name: "搜尋", exact: true });
async function centerOf(page: Page, text: string) {
  const b = (await cardBox(page, text).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
async function open(page: Page, h: Harness, spaceId: string) {
  await page.goto(`${h.baseUrl}/s/${spaceId}`);
  await page.locator(".excalidraw").waitFor();
}
/** edits a card's whole text on the canvas and waits until the server has it */
async function retype(page: Page, h: Harness, spaceId: string, from: string, to: string) {
  const c = await centerOf(page, from);
  await page.mouse.dblclick(c.x, c.y);
  await visible(page.locator(".card-editor .tiptap"));
  await page.waitForFunction(() => !!document.activeElement?.closest(".tiptap"), undefined, { timeout: 5000 });
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(to);
  await page.keyboard.press("Escape");
  await eventually(async () => (await getElements(h, spaceId)).some((e) => e.text === to), true, `${to} saved`);
}

export async function run(h: Harness) {
  const A = await createSpace(h, "書 A");
  const B = await createSpace(h, "書 B");
  const idea = card("sticky", "共用的想法", { x: 0, y: 0 });
  await putElements(h, A, [idea]);
  await putElements(h, B, [card("sticky", "B 原本的卡", { x: 0, y: 0 })]);
  const page = await h.newPage({ loggedIn: true });

  // 1. search (🔍 at the top right) opens with the cursor in the box; A's card is added here, in the middle of the
  // screen, selected
  await open(page, h, B);
  await visible(cardBox(page, "B 原本的卡"));
  equal(await badge(page).count(), 0, "badges before sharing");
  await page.locator(".canvas-nav").getByRole("button", { name: "搜尋" }).click();
  equal(await box(page).evaluate((el) => el === document.activeElement), true, "cursor in the search box");
  await page.keyboard.type("共用的想法");
  const dialog = page.getByRole("dialog", { name: "搜尋" });
  await dialog.locator(".hit", { hasText: "共用的想法" }).getByRole("button", { name: "加到這個白板" }).click();
  await gone(dialog);
  await visible(cardBox(page, "共用的想法"));
  await visible(page.locator(".canvas-page.ts-card-selected"));
  equal(await badge(page).innerText(), "共 2 個白板", "badge in B");
  const inB = (await getElements(h, B)).find((e) => e.text === "共用的想法")!;
  const inA = (await getElements(h, A)).find((e) => e.id === idea.id)!;
  equal([!!inB.cardId, inB.cardId], [true, inA.cardId], "B's copy belongs to A's card");
  // nothing is left to save: the server made the copy
  await visible(syncLight(page, "saved"));

  // 2. searching again says the card is here already, and lists both spaces
  await page.locator(".canvas-page").getByRole("button", { name: "搜尋", exact: true }).click();
  await box(page).fill("共用的想法");
  const hit = dialog.locator(".hit", { hasText: "共用的想法" });
  await visible(hit.getByRole("button", { name: "已在此白板" }));
  equal(await hit.getByRole("button", { name: "已在此白板" }).isDisabled(), true, "already here is disabled");
  await visible(hit.getByText("書 A、書 B"));
  await page.keyboard.press("Escape");
  await gone(dialog);

  // 3. editing the copy in B changes the card in A, and A, open in another window, shows it without reloading
  const other = await h.newPage({ loggedIn: true });
  await open(other, h, A);
  await visible(cardBox(other, "共用的想法"));
  await retype(page, h, B, "共用的想法", "在 B 改過的想法");
  await eventually(async () => (await getElements(h, A)).find((e) => e.id === idea.id)?.text, "在 B 改過的想法", "A's copy");
  await cardBox(other, "在 B 改過的想法").waitFor({ timeout: 25_000 });
  equal(await other.locator(".canvas-stale").count(), 0, "A flagged as changed");
  // an edit there is based on what B wrote: saved, not refused as a conflict, and B's window follows it in turn
  await retype(other, h, A, "在 B 改過的想法", "兩邊都改過的想法");
  await eventually(async () => (await getElements(h, B)).find((e) => e.id === inB.id)?.text, "兩邊都改過的想法", "B's copy");
  await cardBox(page, "兩邊都改過的想法").waitFor({ timeout: 25_000 });
  equal(await page.locator(".canvas-stale").count(), 0, "B flagged as changed");
  await other.context().close();
  // undo in B must not write B's older text over what A wrote since (Excalidraw's own button: in this harness the
  // shortcut does not reach the canvas). Taking A's text cleared B's undo history, but Excalidraw's clear() tells its
  // button nothing, so the button may still look enabled: pressed, it must undo nothing, here or on the server
  const undo = page.locator('button[aria-label="復原"]');
  if (!(await undo.isDisabled())) await undo.click();
  await page.waitForTimeout(2000);
  await visible(syncLight(page, "saved"));
  equal(await cardBox(page, "兩邊都改過的想法").count(), 1, "B's card after an undo in B");
  equal((await getElements(h, A)).find((e) => e.id === idea.id)?.text, "兩邊都改過的想法", "A after an undo in B");
  await visible(cardBox(page, "兩邊都改過的想法"));

  // 4. the badge selects the card and shows where else it is, in the info panel; going there opens the card
  await page.mouse.click(1200, 760);
  await gone(page.locator(".canvas-page.ts-card-selected"));
  await badge(page).click();
  const panel = page.getByRole("complementary", { name: "資訊" });
  await visible(panel.getByRole("heading", { name: "共用 1" }));
  await visible(page.locator(".canvas-page.ts-card-selected"));
  equal(await panel.getByRole("tab", { name: "這張卡" }).getAttribute("aria-selected"), "true", "the badge opens the card's tab");
  await panel.getByRole("button", { name: "書 A" }).click();
  await page.waitForURL(`${h.baseUrl}/s/${A}`);
  await visible(cardBox(page, "兩邊都改過的想法"));
  await visible(page.locator(".canvas-page.ts-card-selected"));
  equal(await badge(page).innerText(), "共 2 個白板", "badge in A");

  // 5. unsharing B's copy keeps its text and stops the link
  await open(page, h, B);
  await badge(page).click();
  const dialogShown = nextDialog(page);
  await page.getByRole("complementary", { name: "資訊" }).getByRole("button", { name: "解除共用" }).click();
  equal(await dialogShown, "confirm", "unshare asks first");
  await gone(badge(page));
  await visible(page.getByRole("complementary", { name: "資訊" }).getByText("只在這個白板"));
  await retype(page, h, B, "兩邊都改過的想法", "B 自己的版本");
  equal((await getElements(h, A)).find((e) => e.id === idea.id)?.text, "兩邊都改過的想法", "A after B unshared");
}
