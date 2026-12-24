import type { ArticleRecord, HighlightItem } from "@think/shared";
import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import { makePdf } from "../book-fixtures";
import { uploadEbook } from "../fixtures";
import type { Harness } from "../harness";
import { painted } from "../highlight-helpers";

// 文章裡的畫線引用 (ADR 0012): a highlight mentioned alone in an article's paragraph reads as a quote of it, marked
// in its color, its source under it; one mentioned in a sentence stays a link

const QUOTE = "上下文決定 Agent 能力的上限。模型能做什麼，取決於它在這一刻看得到什麼。";

async function made(h: Harness, body: object): Promise<HighlightItem> {
  const res = await h.api("/api/highlights", { method: "POST", body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`highlight not made: ${res.status} ${await res.text()}`);
  return (await res.json()) as HighlightItem;
}
async function article(h: Harness, title: string, body: string): Promise<ArticleRecord> {
  return (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title, body }) })).json()) as ArticleRecord;
}
const quoteIn = (page: Page) => page.locator(".article-read .article-body .highlight-quote");

export async function run(h: Harness) {
  const book = await uploadEbook(h, makePdf({ pages: 3 }), { title: "深入理解 AI Agent" });
  const fromBook = (await made(h, { quote: QUOTE, color: "green", doc: { kind: "book", id: book.id }, locator: { kind: "pdf", page: 2 }, where: "p.2" })).highlight;
  const source = await article(h, "上下文工程筆記", "前言。\n\n記憶不是越多越好，而是越相關越好。\n\n結語。");
  const fromArticle = (await made(h, {
    quote: "記憶不是越多越好", color: "blue", doc: { kind: "article", id: source.id },
    locator: { kind: "article", start: 3, prefix: "前言。", suffix: "，而是越相關越好。" },
  })).highlight;
  const notes = await article(h, "讀書心得", [
    "## 上下文工程", "書裡把這件事講得很直接：", `[[${fromBook.id}|舊的名字]]`,
    `句子中間的 [[${fromBook.id}|那一段]] 照舊是連結。`, "> 文章自己的引言。", `[[${fromArticle.id}|筆記]] `,
  ].join("\n\n"));
  const owner = await h.newPage({ loggedIn: true });

  // 1. alone in its paragraph: a quote of its whole text, marked in its colour, its source (the book and page) under it
  await owner.goto(`${h.baseUrl}/read/${notes.id}`);
  const first = quoteIn(owner).first();
  await visible(first);
  equal(await quoteIn(owner).count(), 2, "both highlights alone in their paragraphs are quotes");
  equal(await first.locator(".hq-text").textContent(), QUOTE, "its whole quote");
  equal(await first.locator(".hq-source").textContent(), "深入理解 AI Agent p.2", "its source");
  equal(await first.getAttribute("class"), "mention highlight-quote hl-green", "in its colour");
  equal(await first.locator(".hq-text > span").evaluate((el) => getComputedStyle(el).backgroundImage.includes("rgb(187, 247, 208)")), true, "marked green");
  equal(await owner.locator(".article-read .article-body blockquote").evaluate((el) => getComputedStyle(el).borderLeftStyle), "solid", "the article's own quote keeps its bar");
  equal(await first.evaluate((el) => getComputedStyle(el).borderLeftStyle), "none", "a highlight's quote has none");

  // 2. in a sentence: still a link, under the highlight's name
  const inSentence = owner.locator(".article-read .article-body p a.mention-highlight");
  equal(await inSentence.count(), 1, "the one in a sentence is a link");
  equal(await inSentence.textContent(), "深入理解 AI Agent p.2", "named as a mention is");

  // 3. a press opens where it is from, at the highlight, which blinks
  await quoteIn(owner).nth(1).click();
  await eventually(async () => new URL(owner.url()).pathname, `/read/${source.id}`, "its article opened");
  equal(new URL(owner.url()).searchParams.get("at"), fromArticle.id, "at the highlight");
  await eventually(() => painted(owner, "focus"), "記憶不是越多越好", "the highlight blinks");

  // 4. in the editor: drawn the same, and kept drawn wherever the caret goes (it is never in it): a press, or the arrow
  //    keys, take the whole quote, with 打開原文 and 刪除 over it; Backspace takes it first and removes it second
  const editNotes = await article(h, "編輯時的引用", [
    "書裡把這件事講得很直接：", `[[${fromBook.id}|舊的名字]]`, "我的想法。", "> 文章自己的引言。", `[[${fromArticle.id}|筆記]] `,
  ].join("\n\n"));
  await owner.goto(`${h.baseUrl}/read/${editNotes.id}?edit`);
  const editing = owner.locator(".article-body-editing");
  const drawn = editing.locator(".highlight-quote");
  const taken = editing.locator(".hq-paragraph.ProseMirror-selectednode");
  await eventually(() => drawn.count(), 2, "drawn in the editor");
  equal(await drawn.first().locator(".hq-text").textContent(), QUOTE, "its whole quote, in the editor");
  await drawn.first().click();
  await visible(taken);
  equal(await drawn.count(), 2, "still drawn once pressed");
  equal(await taken.locator(".hq-text").textContent(), QUOTE, "the one pressed is taken whole");
  const tools = taken.getByRole("group");
  await visible(tools.getByRole("button", { name: "打開原文" }));
  await visible(tools.getByRole("button", { name: "刪除" }));
  // the arrow keys: from the paragraph above, down onto the quote (taken), and down again past it
  await editing.getByText("書裡把這件事講得很直接：").click();
  await owner.keyboard.press("End");
  await gone(taken);
  await owner.keyboard.press("ArrowDown");
  await visible(taken);
  equal(await drawn.count(), 2, "drawn while taken by the arrow keys");
  await owner.keyboard.press("ArrowDown");
  await gone(taken);
  equal(await drawn.count(), 2, "drawn once past it");
  // typing never lands in it: what is typed goes in the paragraph after
  await owner.keyboard.type("下一段的字");
  await visible(editing.locator("p", { hasText: "下一段的字我的想法。" }));
  // Backspace at the start of the paragraph after it: taken first, removed the second time
  await owner.keyboard.press("Home");
  // the browser moves the caret on Home itself; ProseMirror reads it on the selectionchange that follows, so a key
  // pressed at once (a busy machine) went by the caret before it (end of the line) and was not next to the quote
  await owner.waitForTimeout(150);
  await owner.keyboard.press("Backspace");
  await visible(taken);
  equal(await drawn.count(), 2, "taken, not yet removed");
  await owner.keyboard.press("Backspace");
  await eventually(() => drawn.count(), 1, "removed the second time");
  await visible(editing.locator("p", { hasText: "下一段的字" }));
  await owner.keyboard.press("ControlOrMeta+z");
  await eventually(() => drawn.count(), 2, "back with undo");
  // 刪除 removes that quote and nothing else
  await drawn.nth(1).click();
  await taken.getByRole("button", { name: "刪除" }).click();
  await eventually(() => drawn.count(), 1, "removed with 刪除");
  // saved: the quote left is the same one line of markdown it was; the removed one is gone, nothing else changed
  await owner.getByRole("button", { name: "完成" }).click();
  await visible(quoteIn(owner).first());
  const saved = (await (await h.api(`/api/articles/${editNotes.id}`)).json()) as ArticleRecord;
  equal(saved.body.split("\n\n").includes(`[[${fromBook.id}|舊的名字]]`), true, "the quote left is its one line, as it was");
  equal(saved.body.includes(`[[${fromArticle.id}|`), false, "the removed one is gone");
  equal(saved.body.includes("> 文章自己的引言。"), true, "the rest kept");
  equal(saved.body.includes("下一段的字我的想法。"), true, "what was typed kept");
  // 打開原文 opens where it is from, at the highlight, as the reader does
  await owner.goto(`${h.baseUrl}/read/${editNotes.id}?edit`);
  await eventually(() => drawn.count(), 1, "drawn in the editor again");
  await drawn.first().click();
  await taken.getByRole("button", { name: "打開原文" }).click();
  await eventually(async () => new URL(owner.url()).pathname, `/books/${book.id}`, "its book opened");

  // 5. its colour changed elsewhere: the article's quote follows
  await owner.goto(`${h.baseUrl}/read/${notes.id}`);
  await visible(quoteIn(owner).first());
  equal((await h.api(`/api/highlights/${fromBook.id}`, { method: "PATCH", body: JSON.stringify({ base: fromBook.version, color: "pink" }) })).status, 200, "recoloured");
  await owner.reload();
  await eventually(() => quoteIn(owner).first().getAttribute("class"), "mention highlight-quote hl-pink", "in its new colour");

  // 6. its article deleted: the quote stays, its source reads 已刪除, opening nothing
  equal((await h.api(`/api/articles/${source.id}`, { method: "DELETE" })).status, 204, "its article deleted");
  await owner.reload();
  const orphan = owner.locator(".article-read .article-body .highlight-quote.hq-deleted");
  await visible(orphan);
  equal(await orphan.locator(".hq-text").textContent(), "記憶不是越多越好", "its quote stays");
  equal(await orphan.locator(".hq-source").textContent(), "已刪除", "its source 已刪除");
  await orphan.click();
  equal(new URL(owner.url()).pathname, `/read/${notes.id}`, "opens nothing");

  // 7. on a phone: a long source is cut short on its one line, not wrapped
  const long = await uploadEbook(h, makePdf({ pages: 4 }), { title: "一本書名非常非常長的書：深入理解 AI Agent 的設計原理與工程實踐全集" });
  const longOne = (await made(h, { quote: "短的引文。", doc: { kind: "book", id: long.id }, locator: { kind: "pdf", page: 3 }, where: "p.3" })).highlight;
  const phoneNotes = await article(h, "手機", `[[${longOne.id}|長]]`);
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/read/${phoneNotes.id}`);
  const onPhone = quoteIn(phone);
  await visible(onPhone);
  const line = await onPhone.locator(".hq-source").evaluate((el) => ({ high: el.getBoundingClientRect().height, cut: el.scrollWidth > el.clientWidth }));
  equal(line.cut, true, "cut short");
  equal(line.high < 30, true, "on one line");
  await gone(phone.locator(".article-read .article-body p a.mention"));

  // in the editor on a phone: a tap takes it whole, 打開原文 and 刪除 over it
  await phone.goto(`${h.baseUrl}/read/${phoneNotes.id}?edit`);
  const phoneQuote = phone.locator(".article-body-editing .highlight-quote");
  await visible(phoneQuote);
  await phoneQuote.tap();
  const phoneTaken = phone.locator(".article-body-editing .hq-paragraph.ProseMirror-selectednode");
  await visible(phoneTaken);
  await visible(phoneTaken.getByRole("button", { name: "打開原文" }));
  await visible(phoneTaken.getByRole("button", { name: "刪除" }));
}
