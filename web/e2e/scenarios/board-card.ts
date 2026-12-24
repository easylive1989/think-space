import type { Page } from "playwright-core";
import sharp from "sharp";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, getElements, putElements, syncLight, uploadImage } from "../fixtures";

const box = (page: Page) => page.getByRole("searchbox", { name: "搜尋", exact: true });
const cover = async (h: Harness, color: string) =>
  uploadImage(h, await sharp({ create: { width: 60, height: 40, channels: 3, background: color } }).png().toBuffer(), "image/png");
async function open(page: Page, h: Harness, spaceId: string) {
  await page.goto(`${h.baseUrl}/s/${spaceId}`);
  await page.locator(".excalidraw").waitFor();
}
/** the search, at its 白板 results for `q` */
async function searchSpaces(page: Page, q: string) {
  await page.locator(".canvas-nav").getByRole("button", { name: "搜尋" }).click();
  await box(page).fill(q);
  const dialog = page.getByRole("dialog", { name: "搜尋" });
  await visible(dialog.getByRole("heading", { name: "白板" }));
  return dialog;
}

export async function run(h: Harness) {
  const X = await createSpace(h, "讀書會");
  const firstCover = await cover(h, "#c33");
  await h.api(`/api/spaces/${X}`, { method: "PATCH", body: JSON.stringify({ coverFileId: firstCover }) });
  const Y = await createSpace(h, "我的白板");
  await putElements(h, Y, [card("sticky", "Y 原本的卡", { x: 0, y: 0 })]);
  const page = await h.newPage({ loggedIn: true });

  // 1. search finds the space; 加到這個白板 puts it here as a board card, with its name and cover, saved; its name opens it
  await open(page, h, Y);
  await visible(page.locator(".card", { hasText: "Y 原本的卡" }));
  let dialog = await searchSpaces(page, "讀書會");
  await dialog.locator(".space-hits li", { hasText: "讀書會" }).getByRole("button", { name: "加到這個白板" }).click();
  await gone(dialog);
  const board = page.locator(".board-card");
  await visible(board.getByRole("button", { name: "打開白板「讀書會」" }));
  equal(await board.locator("img").getAttribute("src"), `/api/files/${firstCover}/thumb`, "the board card's cover");
  await visible(page.locator(".canvas-page.ts-card-selected"));
  await eventually(async () => (await getElements(h, Y)).filter((e) => e.kind === "board").map((e) => e.text), [`[[${X}|]]`], "board card saved");
  await visible(syncLight(page, "saved"));
  await board.getByRole("button", { name: "打開白板「讀書會」" }).click();
  await page.waitForURL(`${h.baseUrl}/s/${X}`);

  // 2. searching again from Y says the space is here already, and offers nothing for Y itself
  await open(page, h, Y);
  await visible(board);
  dialog = await searchSpaces(page, "讀書會");
  const already = dialog.locator(".space-hits li", { hasText: "讀書會" }).getByRole("button", { name: "已在此白板" });
  equal(await already.isDisabled(), true, "already here is disabled");
  await box(page).fill("我的白板");
  await visible(dialog.locator(".space-hits li", { hasText: "我的白板" }));
  equal(await dialog.locator(".space-hits li", { hasText: "我的白板" }).getByRole("button").count(), 0, "no button for this space");
  await page.keyboard.press("Escape");
  await gone(dialog);

  // 3. renamed and given a new cover, the space shows so on the card when Y opens again
  const secondCover = await cover(h, "#3c3");
  await h.api(`/api/spaces/${X}`, { method: "PATCH", body: JSON.stringify({ name: "讀書會第二季", coverFileId: secondCover }) });
  await open(page, h, Y);
  await visible(board.getByRole("button", { name: "打開白板「讀書會第二季」" }));
  equal(await board.locator("img").getAttribute("src"), `/api/files/${secondCover}/thumb`, "the new cover");

  // 4. the space's 被提到 lists the board card, which opens it in Y
  await open(page, h, X);
  await page.getByRole("button", { name: "資訊" }).click();
  const panel = page.getByRole("complementary", { name: "資訊" });
  await visible(panel.getByText("白板卡"));
  const boardId = (await getElements(h, Y)).find((e) => e.kind === "board")!.id;
  // (the canvas takes ?focus= off the address as soon as it opens: wait for it from before the click)
  await Promise.all([
    page.waitForURL((u) => u.pathname === `/s/${Y}` && u.searchParams.get("focus") === boardId),
    panel.getByText("白板卡").click(),
  ]);
  await visible(board);

  // 5. the space deleted, the card reads 已刪除的白板 and opens nothing; the canvas still works
  equal((await h.api(`/api/spaces/${X}`, { method: "DELETE" })).ok, true, "space deleted");
  await open(page, h, Y);
  await visible(board.getByText("已刪除的白板"));
  equal(await board.getByRole("button").count(), 0, "a deleted space's card has nothing to open");
  await visible(page.locator(".card", { hasText: "Y 原本的卡" }));
}
