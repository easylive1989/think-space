import { buildArticleCard, type ArticleRecord } from "@think/shared";
import type { Page } from "playwright-core";
import { equal, gone, visible } from "../assert";
import { makePdf } from "../book-fixtures";
import { card, createSpace, getElements, putElements } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/place-article-${name}.png` }); };
const post = async (h: Harness, path: string, body: unknown) => (await h.api(path, { method: "POST", body: JSON.stringify(body) })).json();
const cardsOf = async (h: Harness, spaceId: string) => (await getElements(h, spaceId)).filter((e) => e.kind === "reading").map((e) => e.text);

/** 插入白板 (2027-01-01): an article put on a board from its ⋯ menu, as a 文章卡 to the right of what is there. */
export async function run(h: Harness) {
  const folder = (await post(h, "/api/folders", { name: "軟技能" })) as { id: string };
  const article = async (body: Record<string, unknown>) => (await post(h, "/api/articles", body)) as ArticleRecord;
  const note = await article({ title: "責任", folderId: folder.id, body: "### 每個人都有責任\n\n願意背負責任的，才能決定。" });
  const html = await article({ title: "存下來的網頁", body: "<p>網頁的字</p>", format: "html" });

  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/read`);
  const pdf = await page.evaluate(async (bytes) => {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), "講義.pdf");
    form.set("title", "講義");
    form.set("words", "第 1 頁");
    return (await (await fetch("/api/pdfs", { method: "POST", body: form })).json()).article as { id: string };
  }, [...makePdf({ pages: 1 })]);
  const dialog = page.getByRole("dialog", { name: "插入白板" });
  const open = async (p: Page, id: string) => {
    await p.goto(`${h.baseUrl}/read/${id}`);
    await p.getByRole("button", { name: "更多動作" }).last().click();
    await visible(p.getByRole("menuitem", { name: "插入白板…" }));
  };
  const choose = (p: Page) => p.getByRole("menuitem", { name: "插入白板…" }).click();

  // 1. no free board yet: it says to make one
  await post(h, "/api/spaces", { name: "一張心智圖", kind: "mindmap" });
  await open(page, note.id);
  await choose(page);
  await visible(dialog.getByText("還沒有自由白板，先到白板頁建立一個。"));
  await shot(page, "none");
  await dialog.getByRole("button", { name: "取消" }).click();
  await gone(dialog);

  // 2. the free boards, the one it is on marked and not to be chosen; the mind map is not listed
  const plan = await createSpace(h, "讀書計畫");
  const career = await createSpace(h, "職涯回顧");
  await putElements(h, career, [buildArticleCard({ articleId: note.id, x: 0, y: 0, index: null })]);
  const work = await createSpace(h, "工作的原則");
  await putElements(h, work, [card("sticky", "先講結論", { x: 0, y: 0 })]);
  const before = await getElements(h, work);
  await open(page, note.id);
  await shot(page, "menu");
  await choose(page);
  await visible(dialog.getByRole("option", { name: "工作的原則" }));
  equal((await dialog.getByRole("option").allTextContents()).sort(), ["工作的原則", "職涯回顧已在此白板", "讀書計畫"].sort(), "the free boards");
  equal(await dialog.getByRole("option", { name: "職涯回顧" }).getAttribute("aria-disabled"), "true", "on it already");
  await dialog.getByRole("option", { name: "工作的原則" }).click();
  await shot(page, "dialog");

  // 3. found by its name, or told that none is
  const box = dialog.getByRole("combobox", { name: "白板" });
  await box.fill("沒有這個");
  await visible(dialog.getByText("找不到符合「沒有這個」的白板"));
  await box.fill("原則");
  equal(await dialog.getByRole("option").allTextContents(), ["工作的原則"], "found by its name");

  // 4. put there; the board shows it to the right of what it had, which is as it was
  await dialog.getByRole("button", { name: "放進去" }).click();
  await visible(dialog.getByRole("status").filter({ hasText: "已把「責任」放進「工作的原則」" }));
  await shot(page, "done");
  const after = await getElements(h, work);
  equal(await cardsOf(h, work), [`[[${note.id}|]]`], "one article card");
  equal(after.find((e) => e.id === before[0]!.id), before[0], "what was there is as it was");
  await dialog.getByRole("link", { name: "打開白板" }).click();
  await page.waitForURL(`**/s/${work}`);
  const shown = page.locator(".article-card");
  await visible(shown.getByText("責任", { exact: true }));
  const [sticky, placed] = [await page.locator(".card", { hasText: "先講結論" }).boundingBox(), await shown.boundingBox()];
  equal(placed!.x >= sticky!.x + sticky!.width, true, "to the right of what was there");
  await shot(page, "board");

  // 5. opened again, that board is marked too
  await open(page, note.id);
  await choose(page);
  await visible(dialog.getByRole("option", { name: "工作的原則" }));
  equal(await dialog.getByRole("option", { name: "工作的原則" }).getAttribute("aria-disabled"), "true", "marked now");

  // 6. a web page kept as HTML and a PDF go on a board too
  for (const a of [html, pdf]) {
    await open(page, a.id);
    await choose(page);
    await dialog.getByRole("option", { name: "讀書計畫" }).click();
    await dialog.getByRole("button", { name: "放進去" }).click();
    await visible(dialog.getByRole("status").filter({ hasText: "放進「讀書計畫」" }));
  }
  equal((await cardsOf(h, plan)).sort(), [`[[${html.id}|]]`, `[[${pdf.id}|]]`].sort(), "both on the board");

  // 7. on a phone: a sheet from the bottom, its rows and buttons inside the screen
  const phone = await h.newPage({ loggedIn: true });
  await phone.setViewportSize({ width: 375, height: 740 });
  await open(phone, note.id);
  await shot(phone, "phone-menu");
  await choose(phone);
  const sheet = phone.getByRole("dialog", { name: "插入白板" });
  await visible(sheet.getByRole("option", { name: "讀書計畫" }));
  await shot(phone, "phone-dialog");
  const at = (await sheet.boundingBox())!;
  equal([at.x, at.width, Math.round(at.y + at.height)], [0, 375, 740], "across the bottom of the screen");
  await sheet.getByRole("button", { name: "放進去" }).click();
  await visible(sheet.getByRole("status"));
  equal((await cardsOf(h, plan)).length, 3, "put there from the phone");
}
