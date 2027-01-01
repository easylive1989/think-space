import type { Page } from "playwright-core";
import { equal, eventually, visible } from "../assert";
import { pressSend } from "../ai-dialog";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { defaultChapters, makeEpub, makePdf } from "../book-fixtures";
import { keepAiKeys, uploadEbook } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/**
 * 問 AI reads a book's words (2026-12-18, Paul's ask; ADR 0060): with read_book, a book named with @ is read chapter by
 * chapter and cited; a book outside the scope is not read; a paper book (no e-book file) says why it cannot be.
 * Read as an article by mistake, it is said to be a book and which tool reads it (ADR 0147), not just not found.
 * A citation of a chapter (「書名 · 章名」) or a page (「書名 p.2」) opens the book there (2026-12-19), once.
 */
const TITLES = ["第 1 章 Agent 入門", "第 2 章 上下文工程", "第 3 章 RAG 與知識庫"];
/** the words of the EPUB on the screen */
const shownText = (page: Page) => page.locator("foliate-view").evaluate((el) => (el as unknown as { lastLocation?: { range?: Range } }).lastLocation?.range?.toString() ?? "");
export async function run(h: Harness) {
  const book = await uploadEbook(h, makeEpub({ title: "深入理解 AI Agent", author: "李博杰", chapters: defaultChapters(3, 6).map((c, i) => ({ ...c, title: TITLES[i]! })) }), { title: "深入理解 AI Agent" });
  const pdf = await uploadEbook(h, makePdf({ pages: 3 }), { title: "快思慢想" });
  const paper = (await (await h.api("/api/listed-books", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "紙本的書" }) })).json()).id as string;
  await h.api("/api/folders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "工作" }) });
  const tool = (name: string, input: unknown) => ({ name, input });
  const script = (question: string, tools: unknown[], answer?: string) =>
    `${question} 工具：${JSON.stringify(tools)}${answer ? `\n回答：${answer}` : ""}`;

  const page = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  const dialog = page.locator("dialog.ask-dialog");
  const box = page.getByRole("textbox", { name: "問題" });
  const tags = page.locator(".ask-form").getByRole("list", { name: "指定的" });
  const options = page.locator(".mention-menu [role=option]");
  const lastAnswer = () => page.locator(".ask-message").last();
  const say = async (words: string) => {
    const n = await page.locator(".ask-message").count();
    await box.fill(words);
    await pressSend(page);
    await eventually(() => page.locator(".ask-message").count(), n + 1, "the question shown");
    await visible(lastAnswer().locator(".ask-reply, .empty-note, .error").first());
    await eventually(() => page.locator(".ask-running").count(), 0, "done");
  };
  /** the results of the tools in the newest request to the model, as text */
  const results = (): string[] => h.claude.requests.at(-1).messages
    .flatMap((m: any) => (Array.isArray(m.content) ? m.content.filter((c: any) => c.type === "tool_result") : []))
    .map((c: any) => (typeof c.content === "string" ? c.content : JSON.stringify(c.content)));
  const steps = () => lastAnswer().locator("details.ask-steps");

  await page.goto(`${h.baseUrl}/inbox`);
  await page.getByRole("button", { name: "問 AI", exact: true }).click();
  await visible(dialog);

  // 1. a book named with @: read_book reads its contents, then chapter 2; the steps say so; the answer cites the book
  await box.pressSequentially("@深入理解");
  await visible(options.filter({ hasText: "深入理解 AI Agent" }));
  await box.press("Enter");
  await visible(tags.getByText("深入理解 AI Agent"));
  await say(script("第 2 章講什麼", [tool("read_book", { id: book.id }), tool("read_book", { id: book.id, from: 2 })],
    `第 2 章一段一段講下去 [[${book.id}|深入理解 AI Agent 第 2 章]]。`));
  const read = results();
  equal(read[0]!.includes("\"toc\"") && read[0]!.includes("第 3 章"), true, "the contents read");
  equal(read[1]!.includes("段落標記2-1") && !read[1]!.includes("段落標記1-1"), true, "chapter 2 read, from its start");
  equal(JSON.stringify(h.claude.requests.at(-1).messages).includes(`[[${book.id}|深入理解 AI Agent]]`), true, "the book named");
  equal(await steps().locator("summary").textContent(), "找了 0 個地方 · 讀了 2 篇", "what it read");
  await steps().locator("summary").click();
  await visible(steps().locator("li.ok", { hasText: "讀了《深入理解 AI Agent》第 2–3 章" }));
  await visible(lastAnswer().locator(".ask-reply a.ask-cite", { hasText: "1" }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ask-book-read.png` });

  // 1b. the model is told the thing named is a book; read as an article, it is told so, and a new question reads it
  await box.pressSequentially("@深入理解");
  await visible(options.filter({ hasText: "深入理解 AI Agent" }));
  await box.press("Enter");
  await visible(tags.getByText("深入理解 AI Agent"));
  const told = () => JSON.stringify(h.claude.requests.at(-1).messages);
  await say(script("書裡有講到 AG-UI 嗎", [tool("read_other_article", { id: book.id }), tool("read_book", { id: book.id, find: "段落標記2-1" })]));
  equal(told().includes(`- ${book.id}：書，用 read_book 讀`), true, "told it is a book");
  equal(results()[0], `「${book.id}」是書，不是文章：請改用 read_book 讀。`, "told which tool reads it");
  equal(results()[1]!.includes("段落標記2-1"), true, "read with the right tool");
  await steps().locator("summary").click();
  await visible(steps().locator("li.failed", { hasText: "用錯工具：這是書，不是文章" }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ask-book-wrong-tool.png` });

  // 2. a book outside the scope (only the folder 工作) is not read
  await page.getByRole("complementary", { name: "問過的問題" }).getByRole("button", { name: "＋ 新問題" }).click();
  await page.locator(".ask-scope-button").click();
  const scopeTicks = page.getByRole("dialog", { name: "範圍" }).getByRole("group", { name: "範圍" });
  await scopeTicks.getByRole("checkbox", { name: "全部" }).check();
  await scopeTicks.getByRole("checkbox", { name: "全部" }).uncheck();
  await scopeTicks.getByRole("checkbox", { name: "工作" }).check();
  await eventually(() => page.locator(".ask-scope-text").textContent(), "範圍：工作", "only 工作");
  await page.keyboard.press("Escape");
  await say(script("這本書在講什麼", [tool("read_book", { id: book.id })]));
  equal(results()[0]!.includes("不在這次問的範圍裡"), true, "the book outside the scope not read");
  await steps().locator("summary").click();
  await visible(steps().locator("li.failed", { hasText: "不在範圍裡" }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ask-book-outside.png` });

  // 3. a paper book: why it cannot be read
  await page.locator(".ask-scope-button").click();
  await scopeTicks.getByRole("checkbox", { name: "全部" }).check();
  await eventually(() => page.locator(".ask-scope-text").textContent(), "範圍：全部（文件、白板、書與畫線）", "everything");
  await page.keyboard.press("Escape");
  await say(script("紙本的書講什麼", [tool("read_book", { id: paper })]));
  equal(results()[0]!.includes("沒有電子書檔"), true, "a paper book has no file to read");
  await steps().locator("summary").click();
  await visible(steps().locator("li.failed", { hasText: "沒有電子書檔" }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ask-book-paper.png` });

  // 5. a citation of a chapter: the sheet says which, 打開這一章 opens the book there and the contents mark it
  await page.getByRole("complementary", { name: "問過的問題" }).getByRole("button", { name: "＋ 新問題" }).click();
  await say(script("第三章", [], `第三章講 RAG [[${book.id}|深入理解 AI Agent · 第 3 章 RAG 與知識庫]]。`));
  await lastAnswer().locator(".ask-reply a.ask-cite").first().click();
  const sheet = page.getByRole("dialog", { name: "出處" });
  await visible(sheet.locator(".ask-sheet-where", { hasText: "書 · 第 3 章 RAG 與知識庫" }));
  if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/ask-book-cite-chapter.png` }); }
  await sheet.getByRole("link", { name: "打開這一章" }).click();
  await eventually(async () => new URL(page.url()).pathname, `/books/${book.id}`, "the book's page");
  await eventually(async () => (await shownText(page)).includes("段落標記3-1"), true, "opened at chapter 3");
  const toc = page.getByRole("complementary", { name: "目錄" });
  if (!(await toc.isVisible())) await page.getByRole("button", { name: "目錄" }).click();
  await visible(toc.locator("[aria-current=location]", { hasText: "第 3 章 RAG 與知識庫" }));
  equal(new URL(page.url()).search, "", "the address loses where it was opened");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ask-book-opened-chapter.png` });
  // 8. read on elsewhere and reloaded: where it was left, not the chapter cited
  await toc.getByRole("button", { name: "第 2 章 上下文工程" }).click();
  await eventually(async () => (await shownText(page)).includes("段落標記2-1"), true, "chapter 2");
  await page.waitForTimeout(3500);
  await page.reload();
  await eventually(async () => (await shownText(page)).includes("段落標記2-1"), true, "reloaded where it was left");

  // 7. a chapter the contents do not have: 打開整篇, where it was left
  await page.getByRole("button", { name: "問 AI", exact: true }).click();
  await visible(dialog);
  await say(script("結語", [], `結語 [[${book.id}|深入理解 AI Agent · 結語]]。`));
  await lastAnswer().locator(".ask-reply a.ask-cite").first().click();
  await visible(sheet.locator(".ask-sheet-where", { hasText: "書 · 深入理解 AI Agent" }));
  await sheet.getByRole("link", { name: "打開整篇" }).click();
  await dialog.waitFor({ state: "hidden" });
  await eventually(async () => (await shownText(page)).includes("段落標記2-1"), true, "where it was left");

  // 6. a page of a PDF: 打開這一頁
  await page.getByRole("button", { name: "問 AI", exact: true }).click();
  await visible(dialog);
  await say(script("第二頁", [], `第二頁 [[${pdf.id}|快思慢想 p.2]]。`));
  await lastAnswer().locator(".ask-reply a.ask-cite").first().click();
  await visible(sheet.locator(".ask-sheet-where", { hasText: "書 · p.2" }));
  await sheet.getByRole("link", { name: "打開這一頁" }).click();
  await eventually(async () => new URL(page.url()).pathname, `/books/${pdf.id}`, "the PDF's page");
  await eventually(() => page.getByLabel("頁碼").inputValue(), "2", "opened at page 2");
}
