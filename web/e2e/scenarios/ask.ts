import type { Locator, Page } from "playwright-core";
import { equal, eventually, gone, visible, sayYes } from "../assert";
import { pressSend } from "../ai-dialog";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { FAKE_AGENT_ONLY_WORDS, FAKE_SEARCH_QUERY } from "../fake-agent";
import sharp from "sharp";
import Database from "better-sqlite3";
import { join } from "node:path";
import { card as stickyCard, createSpace, keepAiKeys, putElements } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/**
 * 問 AI (docs/superpowers/specs/2026-12-01-ask-ai-design.md 6): a question the (fake) agent answers from the owner's
 * documents with numbered citations, each opened in a sheet over the answers, then on its page; the scope; 存成筆記; asking on, new questions, switching and deleting them; 停止; leaving while it works;
 * no key; read-only and no web search; never the inbox; a phone; English; the draft kept on this device;
 * @ (or [[) names an article, a board or a card to read first, whatever the scope; pictures and files sent along, kept
 * with the thread (sent again with later questions, at most 20 files, not served or exported, deleted with the thread).
 * Since 2026-12-03 a dialog over any page, from a floating button (or ⌘/Ctrl+J), not a page of its own: Esc, × and a
 * click outside close it; an answer goes on while it is closed; the old /ask addresses open it; the page's article is
 * offered as a tag. Since 2026-12-20 搜尋網路 (docs/adr/0092-ask-web-search.md): a globe first on the box's line turns the
 * provider's web search on for the questions sent with it; each conversation keeps it as it was left (docs/adr/0146-web-search-per-conversation.md), a new one starts off.
 */
export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const folder = async (name: string) => (await json("/api/folders", { method: "POST", body: JSON.stringify({ name }) })).id as string;
  const article = async (title: string, body: string, folderId?: string) =>
    (await json("/api/articles", { method: "POST", body: JSON.stringify({ title, body, ...(folderId ? { folderId } : {}) }) })).id as string;
  const tool = (name: string, input: unknown) => ({ name, input });
  const script = (question: string, tools: unknown[], answer?: string) =>
    `${question} 工具：${JSON.stringify(tools)}${answer ? `\n回答：${answer}` : ""}`;

  const readId = await folder("讀書");
  const workId = await folder("工作");
  const a = await article("原子習慣筆記", "習慣是複利。每天進步一點。", readId);
  const b = await article("工作筆記", "習慣在工作上也很重要。", workId);
  const held = (await json("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title: "收件匣的習慣", body: "習慣也在收件匣裡。" }) })).article.id as string;
  const spaceId = await createSpace(h, "習慣白板");
  const made = (await json("/api/highlights", {
    method: "POST",
    body: JSON.stringify({ quote: "習慣是複利", color: "yellow", doc: { kind: "article", id: a }, locator: { kind: "article", start: 0, prefix: "", suffix: "。每天進步一點" }, where: "" }),
  }));
  const highlight = (made.highlight?.id ?? made.id) as string;
  if (!highlight) throw new Error(`no highlight made: ${JSON.stringify(made)}`);

  const page = await h.newPage({ loggedIn: true });
  const box = page.getByRole("textbox", { name: "問題" });
  const dialog = page.locator("dialog.ask-dialog");
  const fab = page.getByRole("button", { name: "問 AI", exact: true });
  /** 問 AI's dialog opened from its floating button */
  const openAsk = async () => { await fab.click(); await visible(dialog); };
  const isModal = () => page.evaluate(() => !!document.querySelector("dialog.ask-dialog")?.matches(":modal"));
  const say = async (words: string) => {
    const n = await page.locator(".ask-message").count();
    await box.fill(words);
    await pressSend(page);
    await eventually(() => page.locator(".ask-message").count(), n + 1, "the question shown");
  };
  const lastAnswer = () => page.locator(".ask-message").last();
  const done = async () => { await visible(lastAnswer().locator(".ask-reply, .empty-note, .error").first()); await gone(page.locator(".ask-running")); };
  /** the results of the tools in the newest request to the model, as text */
  const results = (): string[] => h.claude.requests.at(-1).messages
    .flatMap((m: any) => (Array.isArray(m.content) ? m.content.filter((c: any) => c.type === "tool_result") : []))
    .map((c: any) => (typeof c.content === "string" ? c.content : JSON.stringify(c.content)));

  // 8. no key in this browser: told where to set one, no box, nothing asked (the old /ask address opens the dialog over the inbox)
  const before = h.claude.requests.length;
  await page.goto(`${h.baseUrl}/ask`);
  await eventually(async () => new URL(page.url()).pathname, "/inbox", "the old address goes to the inbox");
  await visible(dialog);
  await visible(dialog.getByText("這台裝置還沒設 key", { exact: false }));
  await visible(dialog.getByRole("link", { name: "到設定" }));
  equal(await box.count(), 0, "no box without a key");
  equal(h.claude.requests.length, before, "nothing sent");
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  // T1. not in the ribbon: a round button with no words at the bottom right of every page
  await page.goto(`${h.baseUrl}/inbox`);
  equal(await page.getByRole("navigation", { name: "功能列" }).getByRole("link", { name: "問 AI" }).count(), 0, "not in the ribbon");
  for (const at of ["/inbox", "/read", "/books", "/spaces", "/cards", "/settings", `/s/${spaceId}`]) {
    await page.goto(`${h.baseUrl}${at}`);
    await visible(fab);
    equal((await fab.textContent())?.trim(), "", `only an icon on ${at}`);
    const r = (await fab.boundingBox())!;
    const v = page.viewportSize()!;
    equal(r.x + r.width > v.width - 100 && r.y + r.height > v.height - 160, true, `at the bottom right on ${at}`);
  }
  // T2. ⌘/Ctrl+J opens it, Esc closes it; the button opens it, × closes it and the focus is back on the button; a click outside closes it
  await page.goto(`${h.baseUrl}/inbox`);
  await visible(fab);
  await page.keyboard.press("Control+j");
  await visible(dialog);
  equal(await isModal(), true, "modal: the page under it cannot be used");
  await eventually(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "問題", "the focus in the box");
  await page.keyboard.press("Escape");
  await closed(dialog);
  await openAsk();
  // (2026-12-11) the inbox's list is not something read: nothing named, nothing offered
  equal(await page.locator(".ask-form .ask-named, .ask-form .ask-here").count(), 0, "nothing under the dialog to name");
  await dialog.getByRole("button", { name: "關閉", exact: true }).click();
  await closed(dialog);
  await eventually(() => page.evaluate(() => document.activeElement?.classList.contains("ask-fab")), true, "the focus back on the button");
  await openAsk();
  await page.mouse.click(4, 4);
  await closed(dialog);
  await openAsk();
  await visible(page.getByText("問你讀過的東西"));
  // 21. example questions fill the box, not sent
  const sentBefore = h.claude.requests.length;
  await page.getByRole("group", { name: "可以這樣問" }).getByRole("button", { name: /關於習慣怎麼說/ }).click();
  await eventually(() => box.inputValue(), "我讀過的東西裡，關於習慣怎麼說？", "an example fills the box");
  equal(h.claude.requests.length, sentBefore, "an example is not sent by itself");
  // 22. the scope opens over the box from the scope button; Esc closes it back to the button (T3: and not the dialog)
  const scopeButton = page.locator(".ask-scope-button");
  equal(await scopeButton.getAttribute("aria-expanded"), "false", "the scope closed at first");
  await scopeButton.click();
  const scopePop = page.getByRole("dialog", { name: "範圍" });
  await visible(scopePop.getByRole("checkbox", { name: "全部" }));
  await scopePop.getByRole("checkbox", { name: "全部" }).focus();
  await page.keyboard.press("Escape");
  await gone(scopePop);
  await visible(dialog);
  await eventually(() => page.evaluate(() => document.activeElement?.classList.contains("ask-scope-button")), true, "focus back on the scope button");
  // 13. (T9) a question not sent yet stays on this device: closed and opened again, reloaded; sent, it is gone
  await box.fill("還沒送出的問題");
  await page.keyboard.press("Escape");
  await closed(dialog);
  await openAsk();
  await eventually(() => box.inputValue(), "還沒送出的問題", "kept when opened again");
  await page.reload();
  await openAsk();
  await eventually(() => box.inputValue(), "還沒送出的問題", "kept when reloaded");

  // 1. a question: it searches and reads, the answer's mentions are citations 1 and 2, what it did is folded
  await say(script("習慣怎麼說", [tool("search", { query: "習慣" }), tool("read_other_article", { id: a })],
    `習慣是複利 [[${a}|原子習慣筆記]]，工作上也是 [[${b}|工作筆記]]。`));
  await done();
  equal(await box.inputValue(), "", "sent: the draft is gone");
  await page.reload();
  await openAsk();
  equal(await box.inputValue(), "", "and stays gone");
  // (2026-12-12) reloaded, it opens on a new question; the one asked is among the ones before
  await visible(page.getByText("問你讀過的東西"));
  await page.getByRole("navigation", { name: "之前問過的" }).getByRole("button", { name: /^習慣怎麼說/ }).click();
  await visible(page.locator(".ask-said", { hasText: "習慣怎麼說" }));
  const cites = lastAnswer().locator(".ask-reply a.ask-cite");
  await eventually(() => cites.allTextContents(), ["1", "2"], "two citations, numbered");
  equal(await cites.first().getAttribute("aria-label"), "出處 1：原子習慣筆記", "a citation says what it is");
  const steps = lastAnswer().locator("details.ask-steps");
  equal(await steps.locator("summary").textContent(), "找了 1 個地方 · 讀了 1 篇", "what it looked at");
  await steps.locator("summary").click();
  equal(await steps.locator("li").count(), 2, "both steps listed");
  // U1. what it used, in a line under it (docs/adr/0112-ask-shows-usage.md): three answers of the model's, added up; kept on reload
  const usage = /^Claude \S+ \S+ · (不到 1 秒|\d+ 秒) · 輸入 42（快取 12）、輸出 30 token$/;
  equal(usage.test((await lastAnswer().locator(".ask-usage").textContent())!), true, `what the answer used: ${await lastAnswer().locator(".ask-usage").textContent()}`);
  equal(await lastAnswer().getByRole("list", { name: "出處" }).getByRole("button").count(), 2, "the sources listed under the answer");
  await visible(dialog.locator("#ask-title", { hasText: "習慣怎麼說" }));
  const firstThread = ((await json("/api/ask/ai/threads")).threads as { id: string }[])[0]!.id;
  /** the old address of the first question: the dialog opened at it, over the inbox */
  const firstUrl = `${h.baseUrl}/ask/${firstThread}`;
  // 9. read-only: no web search offered, nothing that writes
  const offered = (h.claude.requests.at(-1).tools ?? []) as any[];
  equal(offered.some((t) => t.type?.startsWith("web_search")), false, "no web search");
  equal(offered.map((t) => t.name).sort(), ["lookup", "read_book", "read_highlights", "read_other_article", "read_other_space", "search"], "read-only tools");
  // 10. the inbox is never found
  equal(results()[0]!.includes(a) && results()[0]!.includes(b), true, "both documents found");
  equal(results()[0]!.includes(held), false, "the inbox's article not found");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ask.png` });

  // 2. (T5) a citation's card on hover; a click opens the source in a sheet over the answers; Esc closes the sheet alone
  await cites.first().hover();
  const card = page.getByRole("tooltip");
  await visible(card);
  equal((await card.locator(".ask-card-where").textContent())?.startsWith("文章 · 讀書"), true, "the card says what and where");
  await cites.first().click();
  const sourceSheet = page.getByRole("dialog", { name: "出處" });
  await visible(sourceSheet.getByRole("heading", { name: "原子習慣筆記" }));
  await page.keyboard.press("Escape");
  await gone(sourceSheet);
  await visible(dialog);

  // 9. a tool that writes is not one it has; 10. the inbox's article is not read
  await say(script("改一下", [tool("edit_article", { edits: [{ old: "習慣", new: "改" }] }), tool("read_other_article", { id: held })]));
  await done();
  equal(await lastAnswer().locator(".ask-steps li.failed").count(), 2, "both refused");
  equal((await json(`/api/articles/${a}`)).body, "習慣是複利。每天進步一點。", "nothing written");

  // 2. a board's citation opens it in the sheet; 打開整篇 makes way for the board's page, and ✨ is back at the conversation
  await say(script("白板與畫線", [tool("lookup", { ids: [spaceId, highlight] })], `白板 [[${spaceId}|習慣白板]]，畫線 [[${highlight}|習慣是複利]]。`));
  await done();
  await lastAnswer().locator(".ask-reply a.ask-cite").first().click();
  await visible(sourceSheet.getByRole("heading", { name: "習慣白板" }));
  await sourceSheet.getByRole("link", { name: "打開整篇" }).click();
  await eventually(async () => new URL(page.url()).pathname, `/s/${spaceId}`, "the board on its page");
  await closed(dialog);
  await openAsk();
  await visible(lastAnswer().locator(".ask-said", { hasText: "白板與畫線" }));
  // (2026-12-11) the board under the dialog is a tag from the start
  await visible(page.locator(".ask-form").getByRole("list", { name: "指定的" }).getByText("習慣白板"));

  // 5. asked on in the same thread: the first turn goes along
  await say("只回答 接著問");
  await visible(lastAnswer().getByText(FAKE_AGENT_ONLY_WORDS));
  equal(JSON.stringify(h.claude.requests.at(-1).messages).includes("習慣怎麼說"), true, "the earlier turns go along");

  // 6. 停止: stopped, and it can be asked again
  await say(script("等一下 慢的", [tool("search", { query: "習慣" }), tool("search", { query: "複利" })]));
  await visible(page.locator(".ask-running"));
  // the model's first answer is in (its tool ran), the second is awaited
  await eventually(() => lastAnswer().locator(".ask-steps li").count(), 1, "the first tool ran");
  await page.locator(".ask-running").getByRole("button", { name: "停止" }).click();
  await visible(lastAnswer().getByText("已停止。"));
  // U2. stopped: at least what the first answer used
  equal(/^Claude \S+ \S+ · (不到 1 秒|\d+ 秒) · 至少輸入 14（快取 4）、輸出 10 token$/.test((await lastAnswer().locator(".ask-usage").textContent())!), true, "stopped: at least what is known");
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/ask-usage-stopped.png` });
  await visible(box);

  // the highlight's citation: 打開整篇 is its article
  const highlightCite = page.locator(".ask-message").nth(2).locator(".ask-reply a.ask-cite").nth(1);
  await highlightCite.click();
  await sourceSheet.getByRole("link", { name: "打開整篇" }).click();
  await eventually(async () => new URL(page.url()).pathname, `/read/${a}`, "the highlight's article");
  await visible(page.locator(".article-read"));
  await closed(dialog);
  // T7. (2026-12-11) the article read under the dialog is a tag from the start; × takes it away (offered again with ＋)
  await openAsk();
  const hereTags = page.locator(".ask-form").getByRole("list", { name: "指定的" });
  const here = dialog.getByRole("button", { name: "＋ 加上正在看的：原子習慣筆記" });
  await visible(hereTags.getByText("原子習慣筆記"));
  equal(await here.count(), 0, "not offered while it is a tag");
  await page.locator(".ask-form").getByRole("button", { name: "拿掉「原子習慣筆記」" }).click();
  await visible(here);
  await gone(hereTags);
  await here.click();
  await visible(hereTags.getByText("原子習慣筆記"));
  await gone(here);
  // T7b. (2026-12-09, 2026-12-11) an inbox article read under the dialog is a tag too, and read without a click
  await page.keyboard.press("Escape");
  await closed(dialog);
  await page.goto(`${h.baseUrl}/inbox/read/${held}`);
  await visible(page.getByRole("heading", { name: "收件匣的習慣" }));
  await openAsk();
  await visible(hereTags.getByText("收件匣的習慣"));
  equal(await hereTags.getByText("原子習慣筆記").count(), 0, "the page left behind is not named");
  // a new page opens on a new question (2026-12-12): asked on in the thread before
  equal(await page.locator(".ask-message").count(), 0, "a new question");
  await page.getByRole("navigation", { name: "之前問過的" }).getByRole("button", { name: /^習慣怎麼說/ }).click();
  await visible(page.locator(".ask-said", { hasText: "習慣怎麼說" }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ask-inbox-here.png` });
  await say(script("這篇在說什麼", [tool("read_other_article", { id: held })], `習慣也在收件匣裡 [[${held}|收件匣的習慣]]。`));
  await done();
  equal(results()[0]!.includes("習慣也在收件匣裡"), true, "the inbox article named is read");
  equal(JSON.stringify(h.claude.requests.at(-1).messages).includes(`[[${held}|收件匣的習慣]]`), true, "the question named it");
  // asked on: it goes again; taken away with ×, the next question goes without it
  await visible(hereTags.getByText("收件匣的習慣"));
  await page.locator(".ask-form").getByRole("button", { name: "拿掉「收件匣的習慣」" }).click();
  await visible(dialog.getByRole("button", { name: "＋ 加上正在看的：收件匣的習慣" }));
  await say("只回答 不用這篇");
  await visible(lastAnswer().getByText(FAKE_AGENT_ONLY_WORDS));
  equal(await lastAnswer().locator(".ask-said .ask-named").count(), 0, "the question named nothing");
  await visible(dialog.getByRole("button", { name: "＋ 加上正在看的：收件匣的習慣" }));
  // closed and opened again: it is a tag again
  await page.keyboard.press("Escape");
  await closed(dialog);
  await openAsk();
  await visible(hereTags.getByText("收件匣的習慣"));
  // the citation of the inbox article (two answers before)
  // its citation: the dialog makes way for the page it is on
  await page.locator(".ask-message").filter({ hasText: "這篇在說什麼" }).locator(".ask-reply a.ask-cite").first().click();
  await closed(dialog);
  equal(new URL(page.url()).pathname, `/inbox/read/${held}`, "still on the inbox article");
  await openAsk();

  // 5. ＋ 新問題 starts afresh; the questions asked before switch and delete
  await page.getByRole("complementary", { name: "問過的問題" }).getByRole("button", { name: "＋ 新問題" }).click();
  await visible(page.getByText("問你讀過的東西"));
  await say("只回答 第二個問題");
  await visible(lastAnswer().getByText(FAKE_AGENT_ONLY_WORDS));
  await eventually(async () => (await json("/api/ask/ai/threads")).threads.length, 2, "two questions");
  const before2 = page.getByRole("navigation", { name: "之前問過的" });
  // 23. the questions asked before are grouped by day (昨天 when midnight has just gone by)
  await visible(before2.getByRole("region", { name: /^(今天|昨天)$/ }).getByRole("button", { name: /^習慣怎麼說/ }));
  await before2.getByRole("button", { name: /^習慣怎麼說/ }).click();
  await visible(page.locator(".ask-said", { hasText: "習慣怎麼說" }));
  sayYes(page);
  await before2.getByRole("button", { name: /「只回答 第二個問題.*」的選單/ }).click();
  await page.getByRole("menuitem", { name: "刪除" }).click();
  await eventually(async () => (await json("/api/ask/ai/threads")).threads.length, 1, "one left");

  // 7. (T8) closed while it works: it finishes anyway, the button says so, and opened again it is there
  await page.getByRole("complementary", { name: "問過的問題" }).getByRole("button", { name: "＋ 新問題" }).click();
  await say(script("等一下 離開", [tool("search", { query: "習慣" }), tool("search", { query: "複利" })], "離開了也答完。"));
  await visible(page.locator(".ask-running"));
  await page.keyboard.press("Escape");
  await closed(dialog);
  await visible(page.getByRole("status").filter({ hasText: "問 AI 回答好了" }), 20_000);
  await openAsk();
  await visible(page.locator(".ask-reply", { hasText: "離開了也答完。" }));
  await gone(page.getByRole("status").filter({ hasText: "問 AI 回答好了" }));

  // 20. an answer's formulas are drawn as an article's are ($…$, $$…$$), not left as their source
  await page.getByRole("complementary", { name: "問過的問題" }).getByRole("button", { name: "＋ 新問題" }).click();
  await say(script("公式", [], "臨界值 $t_{\\alpha/2,\\,df}$，P 值 $P = 2 \\times P(T > |t|)$\\n\\n$$\\sqrt{a}$$"));
  await done();
  const formulas = lastAnswer().locator(".ask-reply");
  await eventually(() => formulas.locator("span.math[data-math='inline'] math").count(), 2, "both inline formulas drawn");
  await visible(formulas.locator(".math-block math msqrt"));
  equal((await formulas.textContent())?.includes("$"), false, "no formula left as its source");

  // 3. the scope: only 讀書; found and read only there
  await page.getByRole("complementary", { name: "問過的問題" }).getByRole("button", { name: "＋ 新問題" }).click();
  await page.locator(".ask-scope-button").click();
  const ticks = page.getByRole("dialog", { name: "範圍" }).getByRole("group", { name: "範圍" });
  await ticks.getByRole("checkbox", { name: "全部" }).uncheck();
  await ticks.getByRole("checkbox", { name: "讀書" }).check();
  await eventually(() => page.locator(".ask-scope-text").textContent(), "範圍：讀書", "the scope said over the box");
  await say(script("只在讀書", [tool("search", { query: "習慣" }), tool("read_other_article", { id: b })]));
  await done();
  equal(results()[0]!.includes(a), true, "讀書's article found");
  equal(results()[0]!.includes(b), false, "工作's article not found");
  equal(results()[1]!.includes("不在這次問的範圍裡"), true, "工作's article not read");
  equal(JSON.stringify(h.claude.requests.at(-1).messages).includes("讀書"), true, "the model is told the scope");

  // 4. 存成筆記: a note in 未分類 with the sources, listed by the article it cites (T6: the old address of a question opens it)
  await page.goto(firstUrl);
  await eventually(async () => new URL(page.url()).pathname, "/inbox", "over the inbox");
  await visible(dialog.locator("#ask-title", { hasText: "習慣怎麼說" }));
  await visible(page.locator(".ask-message").first().locator(".ask-reply"));
  await page.locator(".ask-message").first().getByRole("button", { name: "存成筆記" }).click();
  await visible(page.getByRole("status").getByText("已存成筆記"));
  const notes = ((await json("/api/articles")) as { id: string; folderId?: string | null; title: string }[]).filter((x) => x.title.startsWith("習慣怎麼說"));
  equal(notes.length, 1, "one note");
  equal(notes[0]!.folderId ?? null, null, "in 未分類");
  const note = await json(`/api/articles/${notes[0]!.id}`);
  equal(note.body.includes("## 出處") && note.body.includes(`[[${a}|原子習慣筆記]]`), true, "the sources in the note");
  equal(JSON.stringify(await json(`/api/articles/${a}/relations`)).includes(notes[0]!.id), true, "被提到 lists the note");

  // W1–W6 (2026-12-20) 搜尋網路: the globe is first on the box's line, as big as 📎, and off when the dialog opens
  await page.reload();
  await openAsk();
  const web = dialog.getByRole("button", { name: "搜尋網路", exact: true });
  const searchOffered = () => ((h.claude.requests.at(-1).tools ?? []) as any[]).some((t) => t.type?.startsWith("web_search"));
  await visible(web);
  equal(await web.getAttribute("aria-pressed"), "false", "off when it opens");
  equal(await dialog.locator(".ask-box-bar > :first-child").getAttribute("aria-label"), "搜尋網路", "first on the box's line");
  // (the dialog grows as it opens: measured again until it stands still)
  await eventually(async () => {
    const [webBox, clipBox] = [(await web.boundingBox())!, (await dialog.getByRole("button", { name: "加檔案" }).boundingBox())!];
    return webBox.width === clipBox.width && webBox.height === clipBox.height && webBox.width === 28;
  }, true, "as big as 📎");
  // W1. off: the model is offered no web search, nothing is searched, the question has no mark
  await say("搜尋網路 只回答 關著");
  await done();
  equal(searchOffered(), false, "off: no web search offered");
  equal(await lastAnswer().locator(".ask-steps li").count(), 0, "off: nothing searched");
  equal(await page.locator(".ask-said").last().locator(".ask-said-web").count(), 0, "off: no mark on the question");
  // W2. on: offered and searched, a step says what for, the question is marked
  await web.click();
  equal(await web.getAttribute("aria-pressed"), "true", "turned on");
  equal(await web.getAttribute("title"), "搜尋網路：開（這一題可以上網）", "says it is on");
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/ask-web-on.png` });
  await say("搜尋網路 只回答 打開");
  await done();
  equal(searchOffered(), true, "on: web search offered");
  await eventually(() => lastAnswer().locator(".ask-steps li").allTextContents(), [`✓ 搜尋了網路：${FAKE_SEARCH_QUERY}`], "on: the web searched");
  await visible(page.locator(".ask-said").last().locator(".ask-said-web", { hasText: "搜尋網路" }));
  equal(await lastAnswer().locator("details.ask-steps summary").textContent(), "找了 0 個地方 · 讀了 0 篇 · 搜尋網路 1 次", "the web's search counted");
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/ask-web-answer.png` });
  // W3. kept on for the next question; turned off, the next one does not search
  equal(await web.getAttribute("aria-pressed"), "true", "still on after sending");
  await web.click();
  await say("搜尋網路 只回答 又關了");
  await done();
  equal(searchOffered(), false, "turned off: no web search offered");
  // W4. ＋ 新問題, and the dialog closed and opened again on it: off
  await page.getByRole("complementary", { name: "問過的問題" }).getByRole("button", { name: "＋ 新問題" }).click();
  equal(await web.getAttribute("aria-pressed"), "false", "a new question: off");
  await web.click();
  await page.keyboard.press("Escape");
  await closed(dialog);
  await openAsk();
  equal(await web.getAttribute("aria-pressed"), "false", "a new question, opened again: off");
  // W5. reloaded and picked from the ones before: only the question that searched is marked, and off as it was left
  const askedBefore = page.getByRole("navigation", { name: "之前問過的" });
  const pickWeb = async () => {
    await page.reload();
    await openAsk();
    await askedBefore.getByRole("button", { name: /^搜尋網路 只回答 關著/ }).click();
    await visible(page.locator(".ask-said", { hasText: "又關了" }));
  };
  await pickWeb();
  equal(await page.locator(".ask-said .ask-said-web").count(), 1, "one question marked");
  await visible(page.locator(".ask-said", { hasText: "打開" }).locator(".ask-said-web"));
  equal(await web.getAttribute("aria-pressed"), "false", "off as its last question was");
  // W7 (2027-01-01). the conversation keeps it: used once, on when the dialog opens again and after a reload, and it searches
  await web.click();
  await say("搜尋網路 只回答 留著");
  await done();
  await page.keyboard.press("Escape");
  await closed(dialog);
  await openAsk();
  equal(await web.getAttribute("aria-pressed"), "true", "opened again: still on");
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/ask-web-kept-on.png` });
  await pickWeb();
  await eventually(() => web.getAttribute("aria-pressed"), "true", "after a reload: still on");
  await say("搜尋網路 只回答 接著問");
  await done();
  equal(searchOffered(), true, "the next question may search, the globe not pressed again");
  // W8. turned off with nothing sent: off when the dialog opens again and after a reload; then nothing is searched
  await web.click();
  await page.keyboard.press("Escape");
  await closed(dialog);
  await openAsk();
  equal(await web.getAttribute("aria-pressed"), "false", "opened again: still off");
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/ask-web-kept-off.png` });
  await pickWeb();
  equal(await web.getAttribute("aria-pressed"), "false", "after a reload: still off");
  await say("搜尋網路 只回答 不搜了");
  await done();
  equal(searchOffered(), false, "off: no web search offered");
  // W9. another conversation is not touched by it
  await web.click();
  await page.getByRole("complementary", { name: "問過的問題" }).getByRole("button", { name: "＋ 新問題" }).click();
  equal(await web.getAttribute("aria-pressed"), "false", "a new question: off");
  await askedBefore.getByRole("button", { name: /^搜尋網路 只回答 關著/ }).click();
  await eventually(() => web.getAttribute("aria-pressed"), "true", "back on it: on as it was left");

  // 14–19. @ names what to read first, whatever the scope
  const sticky = stickyCard("sticky", "便利貼上的習慣迴圈", { x: 0, y: 0 });
  await putElements(h, spaceId, [sticky]);
  await page.getByRole("complementary", { name: "問過的問題" }).getByRole("button", { name: "＋ 新問題" }).click();
  await page.locator(".ask-scope-button").click();
  const scopeTicks = page.getByRole("dialog", { name: "範圍" }).getByRole("group", { name: "範圍" });
  await scopeTicks.getByRole("checkbox", { name: "全部" }).check();
  await scopeTicks.getByRole("checkbox", { name: "全部" }).uncheck();
  await scopeTicks.getByRole("checkbox", { name: "工作" }).check();
  await eventually(() => page.locator(".ask-scope-text").textContent(), "範圍：工作", "only 工作");
  const tags = page.locator(".ask-form").getByRole("list", { name: "指定的" });
  const options = page.locator(".mention-menu [role=option]");
  // 14. @ opens the candidates, narrowed as you type; picking one is a tag, and its @words go
  await box.fill("讀書的 ");
  await box.pressSequentially("@原子");
  await visible(options.filter({ hasText: "原子習慣筆記" }));
  await box.press("Enter");
  await visible(tags.getByText("原子習慣筆記"));
  equal(await box.inputValue(), "讀書的 ", "the @words gone");
  // 15. [[ too; Esc only closes the menu
  await box.pressSequentially("[[習慣白");
  await visible(options.filter({ hasText: "習慣白板" }));
  await box.press("Escape");
  await gone(page.locator(".mention-menu"));
  equal(await tags.locator("li").count(), 1, "nothing added by Esc");
  await box.fill("讀書的 ");
  // 16. the inbox is not a candidate
  await box.pressSequentially("@收件匣的");
  await visible(page.locator(".mention-menu").getByText("找不到符合的卡片、文章、畫線或白板"));
  await box.press("Escape");
  await box.fill("讀書的 ");
  // 17. a board and a card too; × takes one off
  await box.pressSequentially("@習慣白");
  await options.filter({ hasText: "習慣白板" }).first().click();
  await box.pressSequentially("@便利貼上");
  await options.filter({ hasText: "便利貼上的習慣迴圈" }).first().click();
  equal(await tags.locator("li").count(), 3, "three named");
  // 18. kept with the draft: reloaded, the tags are there
  await page.reload();
  await openAsk();
  await eventually(() => tags.locator("li").count(), 3, "the tags kept");
  await tags.getByRole("button", { name: "拿掉「習慣白板」" }).click();
  equal(await tags.locator("li").count(), 2, "one taken off");
  // 19. sent: read first though out of the scope, shown as tags on the question; the box is empty again
  await say(script("讀書的筆記說什麼", [tool("read_other_article", { id: a }), tool("lookup", { ids: [sticky.id] })]));
  await done();
  equal(results()[0]!.includes("習慣是複利"), true, "the named article read though 讀書 is out of the scope");
  equal(results()[1]!.includes("outside"), false, "the named card looked up");
  const sent = JSON.stringify(h.claude.requests.at(-1).messages);
  equal(sent.includes("使用者指定的") && sent.includes(a) && sent.includes(sticky.id), true, "the model told what was named");
  await visible(lastAnswer().locator(".ask-said").getByRole("list", { name: "指定的" }).getByText("原子習慣筆記"));
  equal(await tags.count(), 0, "no tags left on the box");
  await page.reload();
  await openAsk();
  equal(await tags.count(), 0, "and none kept");

  // 20–23. pictures and files with the question
  const blue = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#2a4fd0" } }).png().toBuffer();
  const attachments = page.getByRole("list", { name: "附件" });
  // 20. 📎
  await page.getByLabel("選擇要附的檔案").setInputFiles([{ name: "藍.png", mimeType: "image/png", buffer: blue }]);
  await visible(attachments.getByText("藍.png"));
  equal(await attachments.locator("img").count(), 1, "a thumbnail");
  // 21. pasted
  await box.focus();
  await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], "貼上的.png", { type: "image/png" }));
    document.querySelector(".ask-box textarea")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, blue.toString("base64"));
  await visible(attachments.getByText("貼上的.png"));
  // 22. what cannot be sent says why
  await page.getByLabel("選擇要附的檔案").setInputFiles([{ name: "程式.exe", mimeType: "application/octet-stream", buffer: Buffer.from([0, 1, 2]) }]);
  await visible(page.getByText("不能附 程式.exe（只收圖片、PDF、文字檔）"));
  equal(await attachments.locator("li").count(), 2, "not attached");
  // 23. sent: the model has the pictures, the question says so, the box is empty again
  await say(script("這兩張圖是什麼", []));
  await done();
  const images = h.claude.requests.at(-1).messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content.filter((c: any) => c.type === "image") : []));
  equal(images.length, 2, "two pictures sent");
  await visible(lastAnswer().locator(".ask-said").getByText("附了 2 個檔案"));
  equal(await attachments.count(), 0, "nothing attached now");

  // 24–29. (2026-12-02) what is attached stays with the thread
  /** the pictures in the newest request to the model: in all, and in the newest message */
  const pictures = () => {
    const asks = h.claude.requests.at(-1).messages.filter((m: any) => m.role === "user" && Array.isArray(m.content) && m.content.some((c: any) => c.type === "text"));
    const count = (m: any) => m.content.filter((c: any) => c.type === "image").length;
    return { all: asks.reduce((n: number, m: any) => n + count(m), 0), last: count(asks.at(-1)) };
  };
  // 24. the next question, nothing attached: the two pictures go along again, with the question they came with
  await say("只回答 再看一次剛剛的圖");
  await done();
  equal(pictures(), { all: 2, last: 0 }, "the earlier pictures sent again, on their own message");
  // 25. the page reloaded: opened, it is a new question (2026-12-12); picked from the ones before, the same thread is there
  await page.reload();
  await openAsk();
  await visible(page.getByText("問你讀過的東西"));
  equal(await page.locator(".ask-message").count(), 0, "a new question, not the last one");
  await page.getByRole("navigation", { name: "之前問過的" }).getByRole("button", { name: /^這兩張圖是什麼/ }).click();
  await visible(lastAnswer());
  await say("只回答 重新整理之後");
  await done();
  equal(pictures(), { all: 2, last: 0 }, "still sent after reloading");
  await page.context().close();

  // 26. past 20 files the oldest are not sent, and the model is told which
  const keyed = { "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY };
  let manyThread = "";
  for (let i = 0; i < 5; i++) {
    const files = Array.from({ length: 5 }, (_, j) => ({ kind: "text", name: `f${i}-${j}.txt`, text: `內容 f${i}-${j}` }));
    const res = await h.api("/api/ask/ai", { method: "POST", headers: keyed, body: JSON.stringify({ text: `只回答 第 ${i} 則`, files, ...(manyThread ? { threadId: manyThread } : {}) }) });
    equal(res.status, 202, `message ${i} taken`);
    manyThread = ((await res.json()) as { threadId: string }).threadId;
    await eventually(async () => ((await json(`/api/ask/ai/threads/${manyThread}`)).jobs as { status: string }[]).every((j) => j.status !== "running"), true, `message ${i} answered`);
  }
  const many = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, many, { claude: FAKE_CLAUDE_KEY });
  await many.goto(`${h.baseUrl}/ask/${manyThread}`);
  await visible(many.locator("dialog.ask-dialog"));
  await eventually(() => many.locator(".ask-message").count(), 5, "the thread opened");
  const manyBox = many.getByRole("textbox", { name: "問題" });
  await manyBox.fill("只回答 最後");
  await manyBox.press("Enter");
  await eventually(() => many.locator(".ask-message").count(), 6, "asked");
  await gone(many.locator(".ask-running"));
  const told = h.claude.requests.at(-1).messages.filter((m: any) => m.role === "user").map((m: any) => JSON.stringify(m.content));
  equal(told.at(-1).includes("沒有一起送來") && told.at(-1).includes("f0-0.txt") && told.at(-1).includes("f0-4.txt"), true, "the oldest five named as left out");
  equal(told.at(-1).includes("f1-0.txt"), false, "the rest are not");
  equal(told.some((t: string) => t.includes("內容 f0-0")), false, "the oldest not sent");
  equal(told.some((t: string) => t.includes("內容 f1-0")), true, "the newer ones are");
  await many.context().close();

  // 27. not served and not exported: no address gives an attachment, the zip has none
  const db = new Database(join(h.dataDir, "e2e.db"), { readonly: true });
  const keptIds = db.prepare("SELECT id FROM agent_files").pluck().all() as string[];
  db.close();
  equal(keptIds.length >= 27, true, "the attachments kept");
  for (const id of keptIds.slice(0, 3)) equal((await h.api(`/api/files/${id}/display`)).status, 404, "not an image of the site");
  const zip = Buffer.from(await (await h.api("/api/export")).arrayBuffer());
  equal(zip.includes(Buffer.from("f1-0.txt")) || zip.includes(Buffer.from(keptIds[0]!)), false, "not in the export");
  // 28. the thread deleted: its attachments go with it
  equal((await h.api(`/api/ask/ai/threads/${manyThread}`, { method: "DELETE" })).status, 204, "thread deleted");
  await eventually(async () => {
    const d = new Database(join(h.dataDir, "e2e.db"), { readonly: true });
    try {
      return [d.prepare("SELECT COUNT(*) FROM agent_files").pluck().get() as number, d.prepare("SELECT COUNT(*) FROM file_drops").pluck().get() as number];
    } finally { d.close(); }
  }, [keptIds.length - 25, 0], "its 25 files gone, from disk too");

  // 11. (T10) a phone: the button beside the tab bar, on its line (2026-12-12; above it until then); the dialog the whole screen from the bottom; the questions before
  // from ☰; a citation opens the source in a sheet, 打開整篇 on its page, and ✨ is back at the conversation
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await keepAiKeys(h, phone, { claude: FAKE_CLAUDE_KEY });
  await phone.goto(`${h.baseUrl}/inbox`);
  const phoneFab = phone.getByRole("button", { name: "問 AI", exact: true });
  await visible(phoneFab);
  const fabBox = (await phoneFab.boundingBox())!;
  const tabsBox = (await phone.getByRole("navigation", { name: "分頁列" }).boundingBox())!;
  equal(Math.round(fabBox.y + fabBox.height / 2), Math.round(tabsBox.y + tabsBox.height / 2), "on the tab bar's line");
  equal(fabBox.x >= tabsBox.x + tabsBox.width, true, "right of the tab bar");
  await phoneFab.click();
  const phoneDialog = phone.locator("dialog.ask-dialog");
  await visible(phone.getByRole("textbox", { name: "問題" }));
  const view = phone.viewportSize()!;
  // (once it stands still: it grows as it opens)
  await eventually(async () => {
    const dialogBox = (await phoneDialog.boundingBox())!;
    return dialogBox.width === view.width && dialogBox.height >= view.height - 20;
  }, true, "the whole screen");
  equal(await phone.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".ask-box textarea")!).fontSize) >= 16), true, "16px in the box");
  await phone.getByRole("button", { name: "之前問過的" }).click();
  const phoneBefore = phone.getByRole("navigation", { name: "之前問過的" });
  await phoneBefore.getByRole("button", { name: /^習慣怎麼說/ }).click();
  await gone(phoneBefore);
  const phoneCite = phone.locator(".ask-message").first().locator(".ask-reply a.ask-cite").first();
  await visible(phoneCite);
  await noScroll(phone);
  await phoneCite.click();
  const sheet = phone.getByRole("dialog", { name: "出處" });
  await visible(sheet.getByRole("heading", { name: "原子習慣筆記" }));
  await noScroll(phone);
  await phone.keyboard.press("Escape");
  await gone(sheet);
  await phone.locator(".ask-message").first().getByRole("list", { name: "出處" }).getByRole("button").first().click();
  await visible(sheet.getByRole("heading", { name: "原子習慣筆記" }));
  await sheet.getByRole("link", { name: "打開整篇" }).click();
  await eventually(async () => new URL(phone.url()).pathname, `/read/${a}`, "the source on its page");
  await closed(phoneDialog);
  await phoneFab.click();
  await visible(phone.locator(".ask-said", { hasText: "習慣怎麼說" }));
  // the box and its buttons fit, and a finger can press send
  await phoneDialog.evaluate((d) => Promise.all(d.getAnimations({ subtree: true }).map((a) => a.finished)));
  const sendBox = await phone.getByRole("button", { name: "送出" }).boundingBox();
  const width = phone.viewportSize()!.width;
  equal(!!sendBox && sendBox.x + sendBox.width <= width && sendBox.height >= 40, true, `send fits and is big enough for a finger: ${JSON.stringify(sendBox)} in ${width}`);
  // W6. 搜尋網路 too: first on the line, a finger presses it, on is shown
  const phoneWeb = phone.getByRole("button", { name: "搜尋網路", exact: true });
  const phoneWebBox = (await phoneWeb.boundingBox())!;
  equal(phoneWebBox.height >= 40 && phoneWebBox.x >= 0, true, `the globe big enough for a finger: ${JSON.stringify(phoneWebBox)}`);
  await phoneWeb.click();
  equal(await phoneWeb.getAttribute("aria-pressed"), "true", "turned on with a finger");
  await noScroll(phone);
  if (SHOTS) await phoneDialog.screenshot({ path: `${SHOTS}/ask-web-phone.png` });
  // U3. what the answer used, on a phone too
  await phone.locator(".ask-usage").last().scrollIntoViewIfNeeded();
  await visible(phone.locator(".ask-usage", { hasText: "輸入 42（快取 12）、輸出 30 token" }));
  await noScroll(phone);
  if (SHOTS) await phoneDialog.screenshot({ path: `${SHOTS}/ask-usage-phone.png` });
  await phone.context().close();

  // 12. English
  // (the keys are kept on 設定 in Chinese, then this device chooses English)
  const en = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, en, { claude: FAKE_CLAUDE_KEY });
  await en.evaluate(() => localStorage.setItem("think.locale", "en"));
  await en.goto(`${h.baseUrl}/inbox`);
  await en.getByRole("button", { name: "Ask AI", exact: true }).click();
  await en.goto(firstUrl);
  await visible(en.getByRole("textbox", { name: "Question" }));
  const enCite = en.locator(".ask-reply a.ask-cite").first();
  await enCite.hover();
  await visible(en.getByRole("tooltip").getByText("Click to open ›"));
  equal((await en.getByRole("tooltip").locator(".ask-card-where").textContent())?.startsWith("Article"), true, "the card in English");
  await visible(en.locator(".ask-usage", { hasText: "42 tokens in (12 cached), 30 out" }));
  await en.context().close();
}

/** 問 AI's dialog closed (it stays in the page, so an answer goes on) */
const closed = (dialog: Locator) => dialog.first().waitFor({ state: "hidden", timeout: 10_000 });

/** the page does not scroll sideways */
async function noScroll(page: Page) {
  equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll");
}
