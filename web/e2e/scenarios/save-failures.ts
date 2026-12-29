import type { Page } from "playwright-core";
import { equal, eventually, gone, nextDialog, visible } from "../assert";
import { card, createSpace, getElements, putElements, syncLight, uploadImage } from "../fixtures";
import type { Harness } from "../harness";
import { caretToEnd } from "../keys";
import { photo } from "../fake-picture";

/**
 * What is typed when the server cannot take it (docs/adr/0125-lost-answers.md, 0126): it stays on the page and on this
 * device, the page says so, and it is saved once the server can. The free board's own failures: scenario canvas.
 */
export async function run(h: Harness) {
  await articleRefused(h);
  await loginGone(h);
  await mindMapRefused(h);
  await serverKilled(h);
}

const make = async (h: Harness, title: string, body: string) =>
  (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title, body }) })).json()).id as string;
const stored = async (h: Harness, id: string) => (await (await h.api(`/api/articles/${id}`)).json()).body as string;
const boardTexts = async (h: Harness, id: string) => (await getElements(h, id)).map((e) => e.text).sort();
const editor = (page: Page) => page.locator(".article-body-editing .ProseMirror");

async function typeInArticle(page: Page, h: Harness, id: string, words: string) {
  await page.goto(`${h.baseUrl}/read/${id}`);
  await page.getByRole("button", { name: "編輯", exact: true }).click();
  await editor(page).click();
  await caretToEnd(page, editor(page));
  await page.keyboard.type(words);
}
/** the draft this device kept is offered; taken, and saved with 完成 */
async function saveDraft(page: Page) {
  const offer = page.getByRole("region", { name: "沒存的草稿" });
  await visible(offer);
  await offer.getByRole("button", { name: "接著編輯" }).click();
  await visible(editor(page));
  await page.getByRole("button", { name: "完成" }).click();
  await gone(editor(page));
}

/** 1. the server fails as 完成 is pressed: the editor stays with the words, and they survive the tab */
async function articleRefused(h: Harness) {
  const id = await make(h, "存不進去", "原本的字");
  const page = await h.newPage({ loggedIn: true });
  const url = `**/api/articles/${id}`;
  await page.route(url, (route) => (route.request().method() === "PATCH" ? route.fulfill({ status: 500, json: { error: "internal" } }) : route.fallback()));
  await typeInArticle(page, h, id, "，斷線時寫的");
  await page.getByRole("button", { name: "完成" }).click();
  await visible(page.getByRole("status").filter({ hasText: "儲存失敗" }));
  await visible(editor(page).getByText("原本的字，斷線時寫的"));
  equal(await stored(h, id), "原本的字", "nothing reached the server");
  // the tab dies; another one offers the words again, and the server takes them now
  const context = page.context();
  await page.close();
  const next = await context.newPage();
  await next.goto(`${h.baseUrl}/read/${id}`);
  await saveDraft(next);
  equal(await stored(h, id), "原本的字，斷線時寫的", "saved once the server takes it");
  await context.close();
}

/** 2. the login ends while an article and a board are being edited: neither loses a word, and both are saved after signing in again */
async function loginGone(h: Harness) {
  const id = await make(h, "登入過期", "原本的字");
  const s = await createSpace(h, "登入過期的白板");
  const page = await h.newPage({ loggedIn: true });
  const context = page.context();
  await typeInArticle(page, h, id, "，過期時寫的");
  const board = await context.newPage();
  await board.goto(`${h.baseUrl}/s/${s}`);
  await visible(board.getByRole("button", { name: "新增便利貼" }));
  await context.clearCookies();

  await page.bringToFront();
  await page.getByRole("button", { name: "完成" }).click();
  await visible(page.getByRole("status").filter({ hasText: "儲存失敗" }));
  await visible(editor(page).getByText("原本的字，過期時寫的"));

  await board.bringToFront();
  await board.getByRole("button", { name: "新增便利貼" }).click();
  await board.locator(".card-editor .tiptap").fill("過期時貼的");
  await board.keyboard.press("Escape");
  await visible(syncLight(board, "blocked").and(board.locator('[aria-label*="請重新登入"]')));
  equal(await boardTexts(h, s), [], "nothing reached the server");

  // signed in again in the same browser: the open board saves by itself, the article's words are there to be saved
  await context.request.post(`${h.baseUrl}/api/auth/login`, { data: { password: h.password } });
  await eventually(() => boardTexts(h, s), ["過期時貼的"], "the board saves by itself", 40_000);
  await page.bringToFront();
  await page.getByRole("button", { name: "完成" }).click();
  await gone(editor(page));
  equal(await stored(h, id), "原本的字，過期時寫的", "the article saved after signing in again");
  await context.close();
}

/** 3. a mind map that cannot save asks before it is left, and saves later all the same */
async function mindMapRefused(h: Harness) {
  const res = await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name: "斷線的地圖", kind: "mindmap" }) });
  const s = (await res.json()).id as string;
  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/s/${s}`);
  await page.locator(".mind-node.centre").click();
  await page.route("**/api/spaces/*/elements", (route) => (route.request().method() === "PUT" ? route.abort() : route.fallback()));
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => !!document.activeElement?.closest(".mind-editor .tiptap"));
  await page.keyboard.type("離線的點子");
  await page.keyboard.press("Enter");
  await visible(syncLight(page, "error"));
  const asked = nextDialog(page);
  await page.getByRole("navigation", { name: "功能列" }).getByRole("link", { name: "白板", exact: true }).click();
  equal(await asked, "confirm", "asks before leaving with a node not saved");
  await visible(page.getByRole("button", { name: "新增白板" }));
  await page.unroute("**/api/spaces/*/elements");
  await eventually(async () => (await boardTexts(h, s)).includes("離線的點子"), true, "the node saved after reconnecting", 40_000);
  await page.context().close();
}

/** 4. the server is killed and starts again: what it said was saved is there, and an open board goes on without a reload */
async function serverKilled(h: Harness) {
  const s = await createSpace(h, "停電");
  await putElements(h, s, [card("sticky", "停電前", { x: 0, y: 0 })]);
  const id = await make(h, "停電的文章", "停電前寫的");
  const picture = await uploadImage(h, await photo(1));
  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/s/${s}`);
  await visible(page.locator(".card", { hasText: "停電前" }));
  await page.getByRole("button", { name: "新增便利貼" }).click();
  await page.locator(".card-editor .tiptap").fill("剛存好的");
  await page.keyboard.press("Escape");
  await visible(syncLight(page, "saved"));

  await h.restartServer();
  equal(await boardTexts(h, s), ["剛存好的", "停電前"].sort(), "the board after the restart");
  equal(await stored(h, id), "停電前寫的", "the article after the restart");
  equal((await h.api(`/api/files/${picture}/display`)).status, 200, "the picture after the restart");
  await page.getByRole("button", { name: "新增便利貼" }).click();
  await page.locator(".card-editor .tiptap").fill("停電後");
  await page.keyboard.press("Escape");
  await eventually(async () => (await boardTexts(h, s)).includes("停電後"), true, "the open board goes on saving", 40_000);
  await page.context().close();
}
