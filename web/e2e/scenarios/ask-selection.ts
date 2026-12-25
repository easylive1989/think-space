import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import { pressSend } from "../ai-dialog";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { FAKE_AGENT_ONLY_WORDS } from "../fake-agent";
import { defaultChapters, makeEpub } from "../book-fixtures";
import { keepAiKeys, uploadEbook } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** selects the words in the first element of the page (or frame) that holds them */
async function select(where: Page, words: string) {
  const found = await where.evaluate((w) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent!.indexOf(w);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + w.length);
      const selection = document.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      return true;
    }
    return false;
  }, words);
  if (!found) throw new Error(`"${words}" is not on the page`);
}

/**
 * 問 AI quotes the words selected on the page as it is opened (2026-12-14, Paul's ask; ADR 0060): in 文件 and in the
 * inbox, in an EPUB's chapter; the quote over the box, × takes it away, sent after the question and shown on it; a long
 * selection sends its start; a new opening takes the selection anew; nothing selected, nothing quoted; a phone.
 */
export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const kept = (await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "ReAct 筆記", body: "Agent 是一個迴圈。ReAct 把推理和行動交錯寫出來。這讓錯誤比較容易被發現。" }) })).id as string;
  const tail = "尾巴在這裡";
  const long = `${"長段落的字。".repeat(500)}${tail}`;
  const longId = (await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "很長的文章", body: long }) })).id as string;
  const held = (await json("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title: "收件匣的文章", body: "收件匣裡有一句要問的話。另一句不問。" }) })).article.id as string;
  const book = await uploadEbook(h, makeEpub({ title: "思考的藝術", author: "杜伯里", chapters: defaultChapters(2, 10) }), { title: "思考的藝術" });

  const page = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  const dialog = page.locator("dialog.ask-dialog");
  const box = page.getByRole("textbox", { name: "問題" });
  const fab = page.getByRole("button", { name: "問 AI", exact: true });
  const quote = page.locator(".ask-form").getByRole("figure", { name: "反白的文字" });
  const tags = page.locator(".ask-form").getByRole("list", { name: "指定的" });
  const lastSaid = () => page.locator(".ask-message").last().locator(".ask-said");
  const sentText = () => JSON.stringify(h.claude.requests.at(-1).messages);
  const close = async () => { await page.keyboard.press("Escape"); await dialog.waitFor({ state: "hidden" }); };
  const ask = async (words: string) => {
    const n = await page.locator(".ask-message").count();
    await box.fill(words);
    await pressSend(page);
    await eventually(() => page.locator(".ask-message").count(), n + 1, "the question shown");
    await visible(page.locator(".ask-message").last().getByText(FAKE_AGENT_ONLY_WORDS));
  };

  // 1. 文件's article: selected, ⌘/Ctrl+J; the quote over the box beside the article's tag; sent after the question, shown on it
  await page.goto(`${h.baseUrl}/read/${kept}`);
  await visible(page.locator(".article-read").getByText(/ReAct 把推理/));
  await select(page, "ReAct 把推理和行動交錯寫出來。");
  await page.keyboard.press("Control+j");
  await visible(dialog);
  await visible(quote.getByText("ReAct 把推理和行動交錯寫出來。"));
  await visible(tags.getByText("ReAct 筆記"));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ask-selection-box.png` });
  await ask("只回答 這段在說什麼");
  equal(sentText().includes("只回答 這段在說什麼\\n\\n> ReAct 把推理和行動交錯寫出來。"), true, "the quote went after the question");
  await visible(lastSaid().getByRole("figure", { name: "反白的文字" }).getByText("ReAct 把推理和行動交錯寫出來。"));
  await visible(lastSaid().getByText("只回答 這段在說什麼"));
  await gone(quote);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ask-selection-sent.png` });
  // 7. asked on: the quote sent does not go again
  await ask("只回答 再問一次");
  equal(sentText().split("ReAct 把推理和行動交錯寫出來").length - 1, 1, "only the first question quoted it");
  await close();

  // 5. nothing selected: no quote
  await page.evaluate(() => document.getSelection()?.removeAllRanges());
  await fab.click();
  await visible(dialog);
  await visible(box);
  equal(await quote.count(), 0, "nothing quoted");
  await close();

  // 2. the inbox's article, from the button; 4. × takes it away and the question goes without it
  await page.goto(`${h.baseUrl}/inbox/read/${held}`);
  await visible(page.getByRole("heading", { name: "收件匣的文章" }));
  await select(page, "收件匣裡有一句要問的話。");
  await fab.click();
  await visible(quote.getByText("收件匣裡有一句要問的話。"));
  await visible(tags.getByText("收件匣的文章"));
  await quote.getByRole("button", { name: "拿掉反白的文字" }).click();
  await gone(quote);
  await ask("只回答 不帶這段");
  equal(sentText().includes("收件匣裡有一句要問的話"), false, "the quote taken away was not sent");
  equal(await lastSaid().getByRole("figure").count(), 0, "nothing quoted on the question");
  // 7. closed, another selected, opened again: the new one
  await close();
  await select(page, "另一句不問。");
  await fab.click();
  await visible(quote.getByText("另一句不問。"));
  await close();

  // 6. a long selection: two lines over the box; its start goes, not its end
  await page.goto(`${h.baseUrl}/read/${longId}`);
  await visible(page.locator(".article-read").getByText(new RegExp(tail)));
  await select(page, long);
  await page.keyboard.press("Control+j");
  await visible(quote);
  const lines = await quote.locator("blockquote").evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
  equal(lines <= 2, true, `two lines at most (${lines})`);
  await ask("只回答 這麼長");
  const sent = sentText();
  equal(sent.includes("長段落的字。長段落的字。") && !sent.includes(tail), true, "the start went, not the end");
  await close();

  // 3. an EPUB: the words selected in the chapter's iframe, beside the book's tag
  await page.goto(`${h.baseUrl}/books/${book.id}`);
  await visible(page.getByRole("heading", { name: "思考的藝術", level: 1 }));
  // the chapter is a document of its own, in foliate's iframe
  const selectInBook = (words: string) => page.locator("foliate-view").evaluate((el, w) => {
    const doc = (el as unknown as { renderer?: { getContents?(): { doc: Document }[] } }).renderer?.getContents?.()[0]?.doc;
    const node = doc && [...doc.querySelectorAll("p")].find((p) => p.textContent!.includes(w))?.firstChild;
    if (!doc || !node) return false;
    const at = node.textContent!.indexOf(w);
    const range = doc.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + w.length);
    doc.getSelection()!.removeAllRanges();
    doc.getSelection()!.addRange(range);
    return true;
  }, words);
  await eventually(() => selectInBook("這是第 1 章第 1 段"), true, "selected in the first chapter");
  await fab.click();
  await visible(quote.getByText("這是第 1 章第 1 段"));
  await visible(tags.getByText("思考的藝術"));
  await ask("只回答 書裡這句");
  equal(sentText().includes("> 這是第 1 章第 1 段"), true, "the book's words quoted");
  await close();

  // 8. a phone: the quote fits over the box, and the box is still on the screen
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await keepAiKeys(h, phone, { claude: FAKE_CLAUDE_KEY });
  await phone.goto(`${h.baseUrl}/read/${longId}`);
  await visible(phone.locator(".article-read").getByText(new RegExp(tail)));
  await select(phone, long);
  await phone.getByRole("button", { name: "問 AI", exact: true }).click();
  const phoneQuote = phone.locator(".ask-form").getByRole("figure", { name: "反白的文字" });
  await visible(phoneQuote);
  const view = phone.viewportSize()!;
  const q = (await phoneQuote.boundingBox())!;
  const b = (await phone.getByRole("textbox", { name: "問題" }).boundingBox())!;
  equal(q.x >= 0 && q.x + q.width <= view.width, true, "the quote fits across");
  equal(b.y + b.height <= view.height, true, "the box on the screen");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/ask-selection-phone.png` });
}
