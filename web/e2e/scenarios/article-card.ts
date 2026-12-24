import type { ArticleRecord } from "@think/shared";
import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, getElements, putElements, syncLight } from "../fixtures";

const box = (page: Page) => page.getByRole("searchbox", { name: "搜尋", exact: true });
const json = async (h: Harness, path: string, init: RequestInit) => (await h.api(path, init)).json();
const article = async (h: Harness, body: Record<string, unknown>) =>
  (await json(h, "/api/articles", { method: "POST", body: JSON.stringify(body) })) as ArticleRecord;
async function open(page: Page, h: Harness, spaceId: string) {
  await page.goto(`${h.baseUrl}/s/${spaceId}`);
  await page.locator(".excalidraw").waitFor();
}
/** the search, at its 文章 results for `q` */
async function searchArticles(page: Page, q: string) {
  await page.locator(".canvas-nav").getByRole("button", { name: "搜尋" }).click();
  await box(page).fill(q);
  const dialog = page.getByRole("dialog", { name: "搜尋" });
  await visible(dialog.getByRole("heading", { name: "文章" }));
  return dialog;
}
const cardsOf = async (h: Harness, spaceId: string) => (await getElements(h, spaceId)).filter((e) => e.kind === "reading");

export async function run(h: Harness) {
  const folder = (await json(h, "/api/folders", { method: "POST", body: JSON.stringify({ name: "讀書" }) })).id as string;
  const note = await article(h, { title: "原子習慣筆記", body: "# 重點\n\n習慣是**複利**，每天進步一點點。", folderId: folder });
  const Y = await createSpace(h, "我的白板");
  await putElements(h, Y, [card("sticky", "Y 原本的卡", { x: 0, y: 0 })]);
  const page = await h.newPage({ loggedIn: true });
  const ac = page.locator(".article-card");

  // 1. search finds the article; 加到這個白板 puts it here as an article card, with its title, folder and first words,
  //    saved; its title opens the article
  await open(page, h, Y);
  await visible(page.locator(".card", { hasText: "Y 原本的卡" }));
  let dialog = await searchArticles(page, "原子習慣");
  await dialog.locator(".article-hits li", { hasText: "原子習慣筆記" }).getByRole("button", { name: "加到這個白板" }).click();
  await gone(dialog);
  await visible(ac.getByRole("button", { name: "打開文章「原子習慣筆記」" }));
  equal(await ac.locator(".article-card-place").textContent(), "讀書", "the card's folder");
  equal(await ac.locator(".article-card-excerpt").textContent(), "重點 習慣是複利，每天進步一點點。", "the card's first words");
  await visible(page.locator(".canvas-page.ts-card-selected"));
  await eventually(async () => (await cardsOf(h, Y)).map((e) => e.text), [`[[${note.id}|]]`], "article card saved");
  await visible(syncLight(page, "saved"));
  await ac.getByRole("button", { name: "打開文章「原子習慣筆記」" }).click();
  await page.waitForURL(`${h.baseUrl}/read/${note.id}`);
  await visible(page.locator(".article-read").getByText("每天進步一點點"));

  // 2. searching again from Y says the article is here already
  await open(page, h, Y);
  await visible(ac);
  dialog = await searchArticles(page, "原子習慣");
  const already = dialog.locator(".article-hits li", { hasText: "原子習慣筆記" }).getByRole("button", { name: "已在此白板" });
  equal(await already.isDisabled(), true, "already here is disabled");
  await page.keyboard.press("Escape");
  await gone(dialog);

  // 3. renamed and rewritten, the article shows so on the card when Y opens again; given a summary, the card shows that
  let now = (await json(h, `/api/articles/${note.id}`, {})) as ArticleRecord;
  await h.api(`/api/articles/${note.id}`, { method: "PATCH", body: JSON.stringify({ title: "原子習慣：第二版", body: "改寫過的開頭。", base: now.version }) });
  await open(page, h, Y);
  await visible(ac.getByRole("button", { name: "打開文章「原子習慣：第二版」" }));
  equal(await ac.locator(".article-card-excerpt").textContent(), "改寫過的開頭。", "the new first words");
  await h.api(`/api/articles/${note.id}`, { method: "PATCH", body: JSON.stringify({ summary: "一本談習慣的書" }) });
  await open(page, h, Y);
  await eventually(() => ac.locator(".article-card-excerpt").textContent(), "一本談習慣的書", "the summary");

  // 4. the article's 被提到 lists the article card, which opens it in Y
  const cardId = (await cardsOf(h, Y))[0]!.id;
  await page.goto(`${h.baseUrl}/read/${note.id}`);
  await page.getByRole("tab", { name: /^被提到/ }).click();
  const side = page.locator(".reader-side");
  await visible(side.getByText("文章卡"));
  // (the canvas takes ?focus= off the address as soon as it opens: wait for it from before the click)
  await Promise.all([
    page.waitForURL((u) => u.pathname === `/s/${Y}` && u.searchParams.get("focus") === cardId),
    side.getByText("文章卡").click(),
  ]);
  await visible(ac);

  // 5. reloaded, the card is still there (the card wall leaves it out: server/test/card-wall.test.ts)
  await page.reload();
  await visible(ac.getByRole("button", { name: "打開文章「原子習慣：第二版」" }));

  // 6. an HTML article can be a card too: its words are what it shows
  const html = await article(h, { format: "html", body: "<html><head><title>今日新聞</title><style>p{color:red}</style></head><body><h1>頭條</h1><p>股市 &amp; 天氣</p></body></html>" });
  await open(page, h, Y);
  dialog = await searchArticles(page, "今日新聞");
  await dialog.locator(".article-hits li", { hasText: "今日新聞" }).getByRole("button", { name: "加到這個白板" }).click();
  const htmlCard = ac.filter({ has: page.getByRole("button", { name: "打開文章「今日新聞」" }) });
  await visible(htmlCard);
  equal(await htmlCard.locator(".article-card-excerpt").textContent(), "頭條 股市 & 天氣", "an HTML article's words");
  await eventually(async () => (await cardsOf(h, Y)).length, 2, "the HTML article's card saved");

  // 7. in the 白板 panel beside an article, a card's title opens its article at the left, the panel staying
  const other = await article(h, { title: "另一篇", body: "旁邊的文章。" });
  await page.goto(`${h.baseUrl}/read/${other.id}`);
  await visible(page.locator(".article-read").getByText("旁邊的文章"));
  await page.getByRole("button", { name: "在旁邊打開", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "旁邊的面板" });
  await panel.getByRole("button", { name: "我的白板" }).click();
  await panel.locator(".article-card").getByRole("button", { name: "打開文章「今日新聞」" }).click();
  await page.waitForURL(`${h.baseUrl}/read/${html.id}`);
  await visible(panel.locator(".excalidraw"));
  await page.goto(`${h.baseUrl}/s/${Y}`);

  // 8. the article deleted, its card reads 已刪除的文章 and opens nothing; the canvas still works
  equal((await h.api(`/api/articles/${note.id}`, { method: "DELETE" })).ok, true, "article deleted");
  await open(page, h, Y);
  const deleted = page.locator(".article-card.article-missing");
  await visible(deleted.getByText("已刪除的文章"));
  equal(await deleted.getByRole("button").count(), 0, "a deleted article's card has nothing to open");
  await visible(page.locator(".card", { hasText: "Y 原本的卡" }));
  await visible(htmlCard);
}
