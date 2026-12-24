import type { Locator, Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import { makePdf } from "../book-fixtures";
import { createSpace, getElements, uploadEbook } from "../fixtures";
import type { Harness } from "../harness";
import { highlightsOf, nextConfirm, painted } from "../highlight-helpers";

interface Ebook { id: string; coverFileId?: string; progress?: { locator: { kind: "pdf"; page: number; offset?: number }; fraction: number } }

/** the page whose top is at the top of the view, and how far down that page the view's top is (0 to 1) */
const topOfView = (page: Page) => page.locator(".pdf-container").evaluate((c) => {
  const pages = [...c.querySelectorAll<HTMLElement>(".page[data-page-number]")];
  const at = pages.filter((p) => p.offsetTop <= c.scrollTop + 1).pop() ?? pages[0]!;
  return { page: Number(at.dataset.pageNumber), down: (c.scrollTop - at.offsetTop) / at.offsetHeight };
});
const pageWidth = (page: Page, n: number) => page.locator(`.page[data-page-number="${n}"]`).evaluate((p) => p.getBoundingClientRect().width);
const textOf = (page: Page, n: number) => page.locator(`.page[data-page-number="${n}"] .textLayer`).textContent();

/** two fingers moving apart (or together) through Chrome's touch input */
async function pinch(page: Page, center: { x: number; y: number }, from: number, to: number, steps = 12) {
  const cdp = await page.context().newCDPSession(page);
  const points = (d: number) => [{ x: center.x - d / 2, y: center.y, id: 0 }, { x: center.x + d / 2, y: center.y, id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(from) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(from + ((to - from) * i) / steps) });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

export async function run(h: Harness) {
  const getEbook = async (id: string) => (await (await h.api(`/api/books/${id}`)).json()) as Ebook;
  // no cover: the reader draws one from the first page
  const book = await uploadEbook(h, makePdf({
    pages: 12, title: "快思慢想",
    outline: [{ title: "第一部 兩個系統", page: 1 }, { title: "第二部 捷思與偏誤", page: 5 }, { title: "第三部 過度自信", page: 10 }],
  }), { title: "快思慢想" });
  equal(book.coverFileId, undefined, "uploaded without a cover");

  // from the shelf to the book
  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/books`);
  await owner.getByRole("link", { name: "快思慢想" }).click();
  await owner.waitForURL(`**/books/${book.id}`);
  await visible(owner.getByRole("heading", { name: "快思慢想", level: 1 }));
  // the Chinese of a PDF that does not carry its font is there to select (pdf.js's CMaps)
  await visible(owner.locator('.page[data-page-number="1"] .textLayer span', { hasText: "系統一快速直覺" }));
  if (!(await textOf(owner, 1))?.includes("第 1 頁")) throw new Error(`page 1's text layer: ${await textOf(owner, 1)}`);
  equal(await owner.getByLabel("頁碼").inputValue(), "1", "the first page is shown");
  await visible(owner.getByText("/ 12"));
  // a book with no cover is given its first page
  await eventually(async () => !!(await getEbook(book.id)).coverFileId, true, "a cover drawn from the first page");

  // the table of contents leads into the book
  await owner.getByRole("button", { name: "目錄" }).click();
  await owner.getByRole("complementary", { name: "目錄" }).getByRole("button", { name: "第二部 捷思與偏誤" }).click();
  await eventually(async () => (await topOfView(owner)).page, 5, "the outline's entry opens its page");
  await eventually(() => owner.getByLabel("頁碼").inputValue(), "5", "the bar says which page");
  // beside the title, 還沒被提到: it opens 被提到 at the right, as an article's does
  await owner.getByRole("button", { name: "還沒被提到" }).click();
  await visible(owner.getByRole("complementary", { name: "被提到與畫線" }).getByText("還沒有卡片或文章提到這本書"));
  await owner.getByRole("button", { name: "收合側欄" }).click();
  await gone(owner.getByRole("complementary", { name: "被提到與畫線" }));
  await owner.getByRole("button", { name: "收合目錄" }).click();
  await gone(owner.getByRole("complementary", { name: "目錄" }));
  // ⋯ 書的資訊… opens the book on the shelf this file belongs to
  await owner.getByRole("button", { name: "更多動作" }).click();
  await owner.getByRole("menuitem", { name: "書的資訊…" }).click();
  await eventually(async () => new URL(owner.url()).pathname.startsWith("/books/listed/"), true, "the book's info");
  await owner.goto(`${h.baseUrl}/books/${book.id}`);
  await visible(owner.locator(".pdf-container .page[data-page-number]").first());
  await visible(owner.getByLabel("頁碼"));

  // a page by its number
  await owner.getByLabel("頁碼").fill("9");
  await owner.getByLabel("頁碼").press("Enter");
  await eventually(async () => (await topOfView(owner)).page, 9, "the page asked for is at the top");
  await visible(owner.locator('.page[data-page-number="9"] .textLayer span', { hasText: "標記9" }));

  // search in the book, pages not drawn yet included
  await owner.keyboard.press("Control+f");
  const findBox = owner.getByRole("searchbox", { name: "在書裡搜尋" });
  await visible(findBox);
  await findBox.fill("標記3");
  await visible(owner.getByRole("status").filter({ hasText: "1 / 1" }));
  await eventually(async () => (await topOfView(owner)).page <= 3 && (await topOfView(owner)).page >= 2, true, "the match is shown");
  await visible(owner.locator('.page[data-page-number="3"] .textLayer .highlight'));
  await findBox.fill("標記1");
  await visible(owner.getByRole("status").filter({ hasText: / \/ 4$/ }));
  const first = (await owner.getByRole("status").filter({ hasText: / \/ 4$/ }).textContent())!;
  await findBox.press("Enter");
  await eventually(async () => (await owner.getByRole("status").filter({ hasText: / \/ 4$/ }).textContent()) !== first, true, "Enter goes to the next match");
  await findBox.fill("沒有這個字");
  await visible(owner.getByRole("status").filter({ hasText: "找不到" }));
  await findBox.press("Escape");
  await gone(findBox);

  // zoom, a step at a time
  const zoom = async () => Number((await owner.locator(".book-zoom-value").textContent())!.replace("%", ""));
  const before = await pageWidth(owner, 9);
  const percent = await zoom();
  await owner.getByRole("button", { name: "放大" }).click();
  await eventually(async () => (await zoom()) > percent, true, "the zoom goes up");
  if ((await pageWidth(owner, 9)) <= before) throw new Error("zooming in made the page no wider");
  const bigger = await zoom();
  await owner.getByRole("button", { name: "縮小" }).click();
  await eventually(async () => (await zoom()) < bigger, true, "and down");

  // where it was read is kept, and the book opens there again
  await owner.getByLabel("頁碼").fill("7");
  await owner.getByLabel("頁碼").press("Enter");
  await eventually(async () => (await topOfView(owner)).page, 7, "page 7");
  await owner.locator(".pdf-container").evaluate((c) => { c.scrollTop += 200; });
  const left = await topOfView(owner);
  await eventually(async () => (await getEbook(book.id)).progress?.locator.page, 7, "progress kept a few seconds later");
  const kept = (await getEbook(book.id)).progress!;
  if (!(kept.locator.offset! > 0) || !(kept.fraction > 0.5 && kept.fraction < 0.6)) throw new Error(`progress: ${JSON.stringify(kept)}`);
  await owner.reload();
  await visible(owner.locator('.page[data-page-number="7"] .textLayer span', { hasText: "標記7" }));
  await eventually(async () => {
    const now = await topOfView(owner);
    // at the zoom a book opens with, not the one it was left at
    return now.page === left.page && Math.abs(now.down - left.down) < 0.005;
  }, true, "reopened where it was left");

  // leaving right after a move still keeps it (sent as the page goes)
  await owner.getByLabel("頁碼").fill("2");
  await owner.getByLabel("頁碼").press("Enter");
  await eventually(async () => (await topOfView(owner)).page, 2, "page 2");
  await owner.getByRole("link", { name: "回書庫" }).click();
  await visible(owner.getByRole("heading", { name: "書庫", level: 1 }));
  await eventually(async () => (await getEbook(book.id)).progress?.locator.page, 2, "progress sent on leaving");
  await owner.reload();
  await visible(owner.locator(".book-row", { hasText: "快思慢想" }).getByText("讀到 8%"));

  // a phone: the whole screen, the bar comes and goes with a tap, the page fits the width, two fingers zoom
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/books/${book.id}`);
  await visible(phone.locator('.page[data-page-number="2"] .textLayer span', { hasText: "標記2" }));
  equal(await phone.getByRole("navigation", { name: "分頁列" }).count(), 0, "no tab bar in an open book");
  const width = await pageWidth(phone, 2);
  if (width < 360 || width > 376) throw new Error(`a phone's page fits its width (375), got ${width}`);
  await phone.touchscreen.tap(187, 500);
  await gone(phone.locator(".book-bar"));
  await phone.touchscreen.tap(187, 500);
  await visible(phone.locator(".book-bar"));
  await pinch(phone, { x: 187, y: 450 }, 80, 240);
  await eventually(async () => (await pageWidth(phone, 2)) > width * 1.8, true, "a pinch zooms the book in");
  // the drawer: 目錄 and 被提到
  await phone.getByRole("button", { name: "目錄" }).click();
  if (process.env.E2E_SHOTS) await phone.screenshot({ path: `${process.env.E2E_SHOTS}/book-toc-phone.png` });
  await phone.getByRole("button", { name: "第三部 過度自信" }).click();
  await gone(phone.getByRole("complementary", { name: "目錄" }));
  await eventually(async () => (await topOfView(phone)).page, 10, "the drawer's entry opens its page");
  // the reader has seen the scroll too, a frame later: closed before that, it would save the page it came from
  await eventually(() => phone.getByLabel("頁碼").inputValue(), "10", "the phone's bar says which page");
  // the phone says where it is when it is hidden or closed: close it and wait for that, so it cannot overwrite the
  // owner's place below
  await phone.close();
  await eventually(async () => (await getEbook(book.id)).progress?.locator.page, 10, "the phone's place is saved");

  // read to the end: the whole book is read, though the top of the view never gets to the last page's foot
  await owner.goto(`${h.baseUrl}/books/${book.id}`);
  await visible(owner.locator(".pdf-container .page[data-page-number]"));
  await owner.locator(".pdf-container").evaluate((c) => { c.scrollTop = c.scrollHeight; });
  await owner.getByRole("link", { name: "回書庫" }).click();
  await eventually(async () => (await getEbook(book.id)).progress?.fraction, 1, "read to the end");
  await owner.reload();
  await visible(owner.locator(".book-row", { hasText: "快思慢想" }).getByText("讀完了"));

  // a visitor cannot open a book
  const visitor = await h.newPage();
  await visitor.goto(`${h.baseUrl}/books/${book.id}`);
  await visible(visitor.getByText("書庫只有擁有者能使用"));
  equal(await visitor.locator(".pdf-container").count(), 0, "a visitor gets no reader");

  // highlights, in a book of their own (after the reader's book, which is never mentioned, has been opened from the shelf)
  await highlights(h);
}

const topPage = (page: Page) => page.locator(".pdf-container").evaluate((c) => {
  const pages = [...c.querySelectorAll<HTMLElement>(".page[data-page-number]")];
  // (0 before any page is laid out: the container is there first)
  return Number((pages.filter((p) => p.offsetTop <= c.scrollTop + 1).pop() ?? pages[0])?.dataset.pageNumber ?? 0);
});
const line = (page: Page, pageNumber: number, text: string) =>
  page.locator(`.page[data-page-number="${pageNumber}"] .textLayer span`, { hasText: text }).first();
async function goToPage(page: Page, n: number) {
  await page.getByLabel("頁碼").fill(String(n));
  await page.getByLabel("頁碼").press("Enter");
}
/** clicks the middle of a line of a page */
async function tap(page: Page, pageNumber: number, text: string) {
  const b = (await line(page, pageNumber, text).boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}

/**
 * where a line is once its page has settled: a drag started right after going to a page sometimes selected only the
 * first words of the line (a highlight of "認知" instead of the whole line)
 */
async function steadyBox(page: Page, locator: Locator) {
  let last = await locator.boundingBox();
  for (let i = 0; i < 50; i++) {
    await page.waitForTimeout(100);
    const now = await locator.boundingBox();
    if (last && now && JSON.stringify(now) === JSON.stringify(last)) return now;
    last = now;
  }
  throw new Error("the line never stopped moving");
}

/** drags the mouse from the start of one text line of a page to the end of another, as a reader selects */
async function dragSelect(page: Page, pageNumber: number, from: string, to: string) {
  const a = await steadyBox(page, line(page, pageNumber, from));
  const b = await steadyBox(page, line(page, pageNumber, to));
  await page.mouse.move(a.x + 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 });
  await page.mouse.move(b.x + b.width - 1, b.y + b.height / 2, { steps: 3 });
  await page.mouse.up();
}

/** highlights in a PDF: drawn, recoloured, kept, sent to a space, opened from a mention, deleted; and in a PDF article */
async function highlights(h: Harness) {
  const book = await uploadEbook(h, makePdf({ pages: 12, title: "快思慢想" }), { title: "快思慢想" });
  const spaceId = await createSpace(h, "讀書會");
  const owner = await h.newPage({ loggedIn: true });
  const side = owner.getByRole("complementary", { name: "被提到與畫線" });
  const sideTab = async (name: string) => {
    if (!(await side.isVisible())) await owner.getByRole("button", { name: "被提到與畫線" }).click();
    await side.getByRole("tab", { name }).click();
  };

  // 1. two lines of page 4 selected: a colour under them highlights them in it, saved at once
  await owner.goto(`${h.baseUrl}/books/${book.id}`);
  await goToPage(owner, 4);
  await visible(line(owner, 4, "標記4"));
  await dragSelect(owner, 4, "認知偏誤", "系統一快速直覺");
  const menu = owner.getByRole("toolbar", { name: "畫線" });
  await menu.getByRole("button", { name: "綠" }).click();
  await gone(menu);
  await eventually(async () => (await highlightsOf(h, book.id)).length, 1, "the highlight is saved");
  const made = (await highlightsOf(h, book.id))[0]!.highlight;
  equal({ color: made.color, doc: made.doc, locator: made.locator?.kind, page: made.locator?.kind === "pdf" && made.locator.page },
    { color: "green", doc: { kind: "book", id: book.id }, locator: "pdf", page: 4 }, "the highlight");
  // the two lines read as one: no line break between the Chinese of them
  if (!made.quote.includes("高估自己的判斷。標記4。系統一快速直覺") || made.quote.includes("\n")) throw new Error(`the quote: ${JSON.stringify(made.quote)}`);
  const words = made.quote.replace(/\s+/g, "");
  await eventually(() => painted(owner, "green"), words, "drawn in green over the words");
  equal(await owner.evaluate(() => document.getSelection()?.isCollapsed ?? true), true, "the selection goes");

  // 2. it is drawn again when the book opens, and listed in its 畫線
  await owner.reload();
  await goToPage(owner, 4);
  await eventually(() => painted(owner, "green"), words, "drawn again after a reload");
  await sideTab("畫線 1");
  await visible(side.locator(".hl-side-quote", { hasText: "系統一快速直覺" }));

  // 3. tapped, it has a menu: another colour changes it
  await tap(owner, 4, "系統一快速直覺");
  const tapped = owner.getByRole("toolbar", { name: "這段畫線" });
  equal(await tapped.getByRole("button", { name: "綠" }).getAttribute("aria-pressed"), "true", "its colour is pressed");
  await tapped.getByRole("button", { name: "藍" }).click();
  await gone(tapped);
  await eventually(() => painted(owner, "blue"), words, "drawn in blue");
  equal(await painted(owner, "green"), "", "no longer green");
  await eventually(async () => (await highlightsOf(h, book.id))[0]!.highlight.color, "blue", "saved blue");

  // 4. its 送到 space puts it into a space: a card quoting it in its colour, the book's name and page its source
  await tap(owner, 4, "系統一快速直覺");
  await tapped.getByRole("button", { name: "送到…" }).click();
  const dialog = owner.getByRole("dialog", { name: "送到" });
  await dialog.getByRole("option", { name: "讀書會" }).waitFor({ state: "attached" });
  equal(await dialog.getByRole("radiogroup", { name: "畫線顏色" }).count(), 0, "no colour to pick for a highlight drawn");
  await dialog.getByRole("button", { name: "送出" }).click();
  await visible(dialog.getByRole("status").filter({ hasText: "已送到「讀書會」" }));
  const [quoteCard, ...others] = await getElements(h, spaceId);
  equal(others.length, 0, "one card in the space");
  equal({ kind: quoteCard!.kind, cardId: quoteCard!.cardId, text: quoteCard!.text, color: (quoteCard!.data as { customData: { color?: string } }).customData.color },
    { kind: "quote", cardId: made.id, text: `${made.quote}\n\n— [[${made.id}|快思慢想 p.4]]`, color: "blue" }, "the card");
  // the book's 被提到 has it now
  await dialog.getByRole("button", { name: "完成" }).click();
  await sideTab("被提到 1");
  await visible(side.getByText("讀書會"));

  // 5. words going on to the next page are drawn on both
  const across = await h.api("/api/highlights", {
    method: "POST",
    body: JSON.stringify({ quote: "Page 4 of the test book. 第 5 頁", color: "pink", doc: { kind: "book", id: book.id }, locator: { kind: "pdf", page: 4, offset: 0.9 }, where: "p.4" }),
  });
  equal(across.status, 201, "a highlight across two pages");
  await owner.reload();
  await goToPage(owner, 4);
  await eventually(async () => {
    const drawn = await painted(owner, "pink");
    return drawn.length === "Page4ofthetestbook.第5頁".length && drawn.includes("Page4ofthetestbook.") && drawn.includes("第5頁");
  }, true, "drawn at the end of page 4 and the top of page 5");

  // 6. from the space, the card's mention opens the book at the highlight and shows which it is
  await goToPage(owner, 9);
  await eventually(() => topPage(owner), 9, "read on to page 9");
  await owner.goto(`${h.baseUrl}/s/${spaceId}`);
  // (its link once the mention is looked up: a click before that has nowhere to go yet)
  await owner.locator("a.mention-highlight", { hasText: "快思慢想 p.4" }).click();
  await owner.waitForURL(`**/books/${book.id}*`);
  await eventually(async () => (await painted(owner, "focus")).includes("系統一快速直覺"), true, "it blinks");
  await eventually(() => topPage(owner), 4, "opened at the highlight");
  // the address no longer asks for it: coming back opens the book where it was left
  equal(new URL(owner.url()).search, "", "?at= is dropped once the book is open");
  // a look at the highlight leaves where the book is read as it was: it opens again at page 9
  await owner.waitForTimeout(3500);
  await owner.reload();
  await eventually(() => topPage(owner), 9, "a look at the highlight leaves the book where it was read");
  // reading on from the highlight (to the next page) is kept
  await owner.goto(`${h.baseUrl}/s/${spaceId}`);
  await owner.locator("a.mention-highlight", { hasText: "快思慢想 p.4" }).click();
  await eventually(() => topPage(owner), 4, "opened at the highlight again");
  await goToPage(owner, 5);
  await eventually(() => topPage(owner), 5, "on to page 5");
  await owner.reload();
  await eventually(() => topPage(owner), 5, "the page read from the highlight is kept");

  // 7. deleted in the book: no longer drawn on the page, the other one stays (what it asks first, and its cards
  // going with it, are scenario highlights')
  await goToPage(owner, 4);
  await eventually(() => painted(owner, "blue"), words, "drawn before it is deleted");
  await tap(owner, 4, "系統一快速直覺");
  const asked = nextConfirm(owner);
  await tapped.getByRole("button", { name: "刪除" }).click();
  await asked;
  await eventually(() => painted(owner, "blue"), "", "no longer drawn");
  await eventually(async () => (await highlightsOf(h, book.id)).map((i) => i.highlight.color), ["pink"], "the other highlight stays");
  await sideTab("畫線 1");

  await pdfArticle(h, owner, spaceId);
}

/**
 * 8. a PDF uploaded to 文件 (2026-12-05) is highlighted as a book's PDF is: drawn, recoloured, kept, listed in its
 * 畫線, sent to a space; the card's mention opens the article at its page
 */
async function pdfArticle(h: Harness, owner: Page, spaceId: string) {
  const file = makePdf({ pages: 5, title: "講義", salt: "article" });
  await owner.goto(`${h.baseUrl}/read`);
  const id = await owner.evaluate(async (bytes) => {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), "講義.pdf");
    form.set("title", "講義");
    form.set("words", "第 1 頁");
    return (await (await fetch("/api/pdfs", { method: "POST", body: form })).json()).article.id as string;
  }, [...file]);
  await owner.goto(`${h.baseUrl}/read/${id}`);
  await goToPage(owner, 3);
  await visible(line(owner, 3, "標記3"));
  await dragSelect(owner, 3, "認知偏誤", "認知偏誤");
  const menu = owner.getByRole("toolbar", { name: "畫線" });
  await menu.getByRole("button", { name: "黃" }).click();
  await eventually(async () => (await highlightsOf(h, id)).length, 1, "a highlight of the PDF article");
  const made = (await highlightsOf(h, id))[0]!.highlight;
  equal({ doc: made.doc, kind: made.locator?.kind, page: made.locator?.kind === "pdf" && made.locator.page, where: made.where },
    { doc: { kind: "article", id }, kind: "pdf", page: 3, where: "p.3" }, "the highlight: a page of the article");
  await eventually(async () => (await painted(owner, "yellow")).includes("認知偏誤"), true, "drawn in yellow");
  // recoloured, and drawn again after a reload
  await tap(owner, 3, "認知偏誤");
  const tapped = owner.getByRole("toolbar", { name: "這段畫線" });
  await tapped.getByRole("button", { name: "綠" }).click();
  await eventually(async () => (await highlightsOf(h, id))[0]!.highlight.color, "green", "saved green");
  await owner.reload();
  await goToPage(owner, 3);
  await eventually(async () => (await painted(owner, "green")).includes("認知偏誤"), true, "drawn green after a reload");
  // listed in its 畫線
  await owner.getByRole("complementary", { name: "連結、畫線與大綱" }).getByRole("tab", { name: "畫線 1" }).click();
  await visible(owner.locator(".hl-side-quote", { hasText: "認知偏誤" }));
  // sent to a space: the card names the article and its page
  await tap(owner, 3, "認知偏誤");
  await tapped.getByRole("button", { name: "送到…" }).click();
  const dialog = owner.getByRole("dialog", { name: "送到" });
  await dialog.getByRole("option", { name: "讀書會" }).waitFor({ state: "attached" });
  await dialog.getByRole("button", { name: "送出" }).click();
  await visible(dialog.getByRole("status").filter({ hasText: "已送到「讀書會」" }));
  const card = (await getElements(h, spaceId)).find((e) => e.cardId === made.id);
  equal(card?.text.endsWith(`— [[${made.id}|講義 · p.3]]`), true, `the card's source (${card?.text})`);
  // read on to page 5; the card's mention opens the article at page 3
  await dialog.getByRole("button", { name: "完成" }).click();
  await goToPage(owner, 5);
  await owner.goto(`${h.baseUrl}/s/${spaceId}`);
  await owner.locator("a.mention-highlight", { hasText: "講義 · p.3" }).click();
  await owner.waitForURL(`**/read/${id}*`);
  await eventually(() => articleTopPage(owner), 3, "opened at the highlight's page");
  await eventually(async () => (await painted(owner, "focus")).includes("認知偏誤"), true, "it blinks");
}

const articleTopPage = (page: Page) => page.locator(".pdf-article-view .pdf-container").evaluate((c) => {
  const pages = [...c.querySelectorAll<HTMLElement>(".page[data-page-number]")];
  return Number((pages.filter((p) => p.offsetTop <= c.scrollTop + 1).pop() ?? pages[0])?.dataset.pageNumber ?? 0);
});
