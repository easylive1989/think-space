import type { Page } from "playwright-core";
import Database from "better-sqlite3";
import { join } from "node:path";
import { equal, eventually, gone, visible } from "../assert";
import { pressSend } from "../ai-dialog";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { FAKE_REVIEW_NEXT } from "../fake-agent";
import { makePdf } from "../book-fixtures";
import { keepAiKeys, uploadEbook } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** the last day over in Taipei (YYYY-MM-DD; until 5:00 still the one before yesterday), and as the invitation says it (12/22) */
const lastDay = () => new Date(Date.now() + (8 - 5 - 24) * 3600_000).toISOString().slice(0, 10);
const short = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

/**
 * 和 AI 一起回顧 (2026-12-23, docs/superpowers/specs/2026-12-23-review-chat-design.md): opening the site, the owl asks
 * whether to go over the day before (what is opened here is moved to it in the database); 開始回顧 goes
 * over it in 問 AI's dialog a question at a time (the fake AI: fake-agent.ts's reviewAnswer), and 好了，幫我整理 saves a
 * note in 文件 › 回顧. Which day is asked about, two days at most, the tools and a note the owner changed are the
 * server's unit tests (test/http-review-chat.test.ts).
 */
export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json() as Promise<any>;
  const post = (path: string, body: unknown) => json(path, { method: "POST", body: JSON.stringify(body) });
  const put = (path: string, body: unknown) => json(path, { method: "PUT", body: JSON.stringify(body) });
  const day = lastDay();
  const name = `${short(day)} 的回顧`;
  const held = (await post("/api/inbox/articles", { title: "資料一致性模型", body: "一致性", source: "測試" })).article.id as string;
  const article = (await post("/api/articles", { title: "慢慢讀", body: `慢慢讀反而記得更多。\n\n[先放著的](/inbox/read/${held})` })).id as string;
  await post("/api/highlights", {
    quote: "慢慢讀反而記得更多", color: "yellow", doc: { kind: "article", id: article },
    locator: { kind: "article", start: 0, prefix: "", suffix: "。" }, where: "",
  });
  const unremembered = (await post("/api/inbox/articles", { title: "關掉時打開的", body: "x", source: "測試" })).article.id as string;
  const book = await uploadEbook(h, makePdf({ pages: 4, title: "第五項修練" }), { title: "第五項修練" });
  const board = (await post("/api/spaces", { name: "架構白板" })).id as string;
  const mind = (await post("/api/spaces", { name: "系統思考心智圖", kind: "mindmap" })).id as string;

  // 6. what is opened is remembered as the page has been shown a moment, once a day each; not while the asking is off
  const reader = await h.newPage({ loggedIn: true });
  const open = async (path: string) => {
    // (the page left says how long it was read, too)
    const id = path.split("/").at(-1);
    const said = reader.waitForResponse((r) => r.url().endsWith("/api/views") && r.request().postDataJSON().id === id);
    await reader.goto(`${h.baseUrl}${path}`);
    equal((await said).status(), 204, `${path} opened`);
  };
  await put("/api/settings/review", { invite: false });
  await open(`/inbox/read/${unremembered}`);
  // left while still off: read on after it is turned on, it would be remembered from then
  await reader.goto("about:blank");
  await reader.waitForTimeout(500);
  await put("/api/settings/review", { invite: true });
  for (const path of [`/read/${article}`, `/read/${article}`, `/inbox/read/${held}`, `/books/${book.id}`, `/s/${board}`, `/s/${mind}`]) await open(path);
  // a link to the site's own page (the reviews written before 2026-12-25 are full of them) opens here, with no page loaded
  await reader.goto(`${h.baseUrl}/read/${article}`);
  await reader.evaluate(() => { (window as any).stayed = true; });
  await reader.locator(".article-read a", { hasText: "先放著的" }).click();
  await reader.waitForURL(new RegExp(`/inbox/read/${held}$`));
  equal(await reader.evaluate(() => (window as any).stayed), true, "opened in the site");
  await reader.close();
  // no day is over yet: nothing to ask, and nothing comes into the inbox by itself
  equal(await json("/api/review/invite"), { invite: null }, "today is not asked about");
  // the day before is the day all this was on
  {
    const db = new Database(join(h.dataDir, "e2e.db"));
    const noon = Date.parse(`${day}T12:00:00+08:00`);
    // all of it really read (what counts as that is the scenario review-read's)
    db.prepare("UPDATE day_views SET day = ?, at = at - 86400000, read_at = ?").run(day, noon); // still in the order they were opened
    db.prepare("UPDATE highlights SET created_at = ?").run(noon);
    db.prepare("UPDATE articles SET created_at = ?, updated_at = ?").run(noon, noon);
    db.close();
  }

  /** a page of the site, first opened (the invitation is read once as the site opens) */
  const fresh = async (p: Page, path = "/inbox") => {
    const read = p.waitForResponse((r) => r.url().endsWith("/api/review/invite"));
    await p.goto(`${h.baseUrl}${path}`);
    await read;
  };
  const bubbleOf = (p: Page) => p.getByRole("region", { name: "和 AI 一起回顧" });
  const page = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  const bubble = bubbleOf(page);

  // 1. opening the site with a day to go over, on a device with the key: the owl asks, with what the day had
  await fresh(page);
  await visible(bubble.getByText(`要一起回顧 ${short(day)} 嗎？`));
  await visible(bubble.getByText(`${short(day)} 讀了 2 篇文章、翻了 1 本書、開了 2 個白板、畫了 1 條線、寫了 1 篇筆記。大約 5 分鐘。`));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/review-invite.png` });
  // 7. no review written into the inbox (拿掉 2026-12-25)
  equal(await page.getByRole("navigation", { name: "訂閱" }).getByRole("link", { name: /每日回顧/ }).count(), 0, "no 每日回顧 in the inbox");

  // 5. not asked: a device without the key, the asking turned off on 設定 › 閱讀
  const noKey = await h.newPage({ loggedIn: true });
  await fresh(noKey);
  await noKey.waitForTimeout(500);
  equal(await bubbleOf(noKey).count(), 0, "no key on this device: not asked");
  await noKey.close();
  await page.goto(`${h.baseUrl}/settings/reading`);
  const ask = page.getByRole("region", { name: "和 AI 一起回顧" }).getByRole("checkbox", { name: /打開網站時問我要不要回顧/ });
  await visible(ask);
  await eventually(() => ask.isChecked(), true, "on until turned off");
  equal(await page.getByRole("checkbox", { name: /每天產生回顧/ }).count() + await page.getByRole("combobox", { name: "產生的時間" }).count(), 0, "no daily review to set");
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/review-settings.png` });
    const phoneSettings = await h.newPage({ loggedIn: true, device: "phone" });
    await phoneSettings.goto(`${h.baseUrl}/settings/reading`);
    await visible(phoneSettings.getByRole("checkbox", { name: /打開網站時問我要不要回顧/ }));
    await phoneSettings.screenshot({ path: `${SHOTS}/review-settings-phone.png` });
    await phoneSettings.close();
  }
  await ask.uncheck();
  await eventually(async () => (await json("/api/settings/review")).invite, false, "turned off on the server");
  await fresh(page);
  await page.waitForTimeout(500);
  equal(await bubble.count(), 0, "turned off: not asked");
  await page.goto(`${h.baseUrl}/settings/reading`);
  await ask.check();
  await eventually(async () => (await json("/api/settings/review")).invite, true, "on again");

  // 4. 晚點: put off until the site is opened again; 今天不用: not asked about that day again, on any device
  await fresh(page);
  await bubble.getByRole("button", { name: "晚點", exact: true }).click();
  await gone(bubble);
  await page.locator(".app-ribbon").getByRole("link", { name: "文件" }).click();
  await eventually(async () => new URL(page.url()).pathname, "/read", "文件 opened");
  await page.waitForTimeout(300);
  equal(await bubble.count(), 0, "put off while the site stays open");
  await fresh(page);
  await visible(bubble);
  await bubble.getByRole("button", { name: "今天不用" }).click();
  await gone(bubble);
  await fresh(page);
  await page.waitForTimeout(500);
  equal(await bubble.count(), 0, "今天不用: not asked again");
  const other = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, other, { claude: FAKE_CLAUDE_KEY });
  await fresh(other);
  await other.waitForTimeout(500);
  equal(await bubbleOf(other).count(), 0, "nor on another device");
  await other.close();
  // (asked again for the rest: the day is as it was before)
  const db = new Database(join(h.dataDir, "e2e.db"));
  db.prepare("DELETE FROM review_chats").run();
  db.close();

  // the day's conversation could not be read: nothing is begun by itself (it may have one), the owner begins it
  const dialog = page.locator("dialog.ask-dialog");
  await page.route("**/api/review/*/ai/threads", (route) => route.abort());
  await fresh(page);
  await bubble.getByRole("button", { name: "開始回顧" }).click();
  const begin = dialog.locator(".ask-empty").getByRole("button", { name: "開始回顧" });
  await visible(begin);
  equal(await dialog.locator(".ask-message").count(), 0, "nothing sent by itself");
  await page.unroute("**/api/review/*/ai/threads");
  await begin.click();
  await visible(dialog.getByText("你畫了「慢慢讀反而記得更多」，畫它的時候想到什麼？"));
  for (const th of (await json("/api/ai/threads")).threads.filter((x: any) => x.scope === "review")) {
    equal(await page.evaluate(async (path) => (await fetch(path, { method: "DELETE" })).ok, `/api/review/${th.scopeId}/ai/threads/${th.id}`), true, "that conversation deleted");
  }

  // 2. 開始回顧: the dialog on that day's conversation; the AI says what the day was about and asks the first question
  await fresh(page);
  await bubble.getByRole("button", { name: "開始回顧" }).click();
  await visible(dialog.getByRole("heading", { name: name }));
  await visible(dialog.locator(".ask-head-review", { hasText: "回顧" }));
  await visible(dialog.getByText("你畫了「慢慢讀反而記得更多」，畫它的時候想到什麼？"));
  await visible(dialog.getByText("第 1 題 · 大約還有 2 題"));
  // what was read is named in the sentence, not a citation's number
  const reply = dialog.locator(".ask-message").first().locator(".ask-reply");
  equal((await reply.textContent())!.trim().startsWith("那天你讀了《慢慢讀》。"), true, "the article's name in the sentence");
  equal(await dialog.locator("a.ask-cite, .ask-sources").count(), 0, "no numbers, no list of them");
  await reply.locator("a.ask-name").hover();
  await visible(dialog.locator(".ask-card"));
  await gone(bubble);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/review-first.png` });
  const box = dialog.getByRole("textbox", { name: "問題" });
  equal(await box.getAttribute("placeholder"), "回答，或說「好了」結束回顧…", "the box asks for an answer");

  // 3. an answer, and the next question; a quick reply says its words
  await box.fill("想到我一直切去看訊息。");
  await pressSend(page);
  await visible(dialog.getByText(FAKE_REVIEW_NEXT).first());
  await visible(dialog.getByText("第 2 題 · 大約還有 1 題"));
  const quick = dialog.getByRole("group", { name: "快速回覆" });
  await quick.getByRole("button", { name: "跳過這題" }).click();
  await visible(dialog.locator(".ask-said", { hasText: "跳過這題" }));
  await visible(dialog.getByText("第 3 題", { exact: true }));
  await dialog.getByRole("button", { name: "關閉" }).click();

  // 6. a phone: started, not done, so asked again; the bubble is above the tab bar; the same conversation, to go on with
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await keepAiKeys(h, phone, { claude: FAKE_CLAUDE_KEY });
  await fresh(phone);
  const phoneBubble = bubbleOf(phone);
  await visible(phoneBubble);
  const [b, tabs] = await Promise.all([phoneBubble.boundingBox(), phone.locator(".app-tabs").boundingBox()]);
  equal(!!b && !!tabs && b.y + b.height <= tabs.y, true, "the bubble is above the tab bar");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/review-invite-phone.png` });
  await phoneBubble.getByRole("button", { name: "開始回顧" }).click();
  const phoneDialog = phone.locator("dialog.ask-dialog");
  await visible(phoneDialog.getByText("想到我一直切去看訊息。"));
  equal(await phoneDialog.locator(".ask-message").count(), 3, "the same conversation, not begun again");
  const phoneBox = phoneDialog.getByRole("textbox", { name: "問題" });
  await phoneBox.fill("我想試著關掉通知。");
  await phoneBox.press("Enter");
  await eventually(() => phoneDialog.getByText(FAKE_REVIEW_NEXT).count(), 3, "answered on the phone");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/review-phone.png` });
  await phone.close();

  // 3. 好了，幫我整理: a note in 文件 › 回顧, said under the message; done, so the owl asks no more
  await fresh(page);
  await bubble.getByRole("button", { name: "開始回顧" }).click();
  await visible(dialog.getByText("我想試著關掉通知。"));
  await dialog.getByRole("group", { name: "快速回覆" }).getByRole("button", { name: "好了，幫我整理" }).click();
  const note = dialog.locator(".ask-review-note");
  await visible(note.getByText(`${short(day)} 回顧`, { exact: true }));
  await visible(note.getByText("文件 › 回顧"));
  await visible(dialog.getByText("已完成"));
  equal(await dialog.locator(".ask-message").last().locator("details.ask-steps summary").textContent(), "存了回顧筆記", "what it did");
  equal(await dialog.getByRole("group", { name: "快速回覆" }).count(), 0, "no quick replies once done");
  if (SHOTS) { await note.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/review-done.png` }); }
  await note.getByRole("link", { name: "打開筆記" }).click();
  await eventually(async () => new URL(page.url()).pathname.startsWith("/read/"), true, "the note opened");
  await visible(page.getByRole("heading", { name: `${short(day)} 回顧`, exact: true }));
  equal(await dialog.evaluate((el: HTMLDialogElement) => el.open), false, "the dialog makes way for the note");
  const folders = await json("/api/folders");
  const noteId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1)!);
  const saved = await json(`/api/articles/${noteId}`);
  equal(folders.find((f: any) => f.id === saved.folderId)?.name, "回顧", "in 文件 › 回顧");
  await fresh(page);
  await page.waitForTimeout(500);
  equal(await bubble.count(), 0, "done: not asked again");
  equal(await json("/api/review/invite"), { invite: null }, "nothing to ask");

  // …and the conversation is among the ones before, to go on with
  await page.getByRole("button", { name: "問 AI" }).click();
  await dialog.getByRole("button", { name: new RegExp(name) }).first().click();
  await visible(dialog.getByRole("heading", { name }));
  await visible(dialog.locator(".ask-review-note"));
  await box.fill("再補一句：週末要讀完。");
  await pressSend(page);
  await eventually(() => dialog.getByText(FAKE_REVIEW_NEXT).count(), 4, "talked on after it was done");

  // over an article: the review is not about that page, so its tag is not in the box
  await page.goto(`${h.baseUrl}/read/${encodeURIComponent(noteId)}`);
  await page.getByRole("button", { name: "問 AI" }).click();
  await visible(dialog.locator(".ask-named-tag"));
  await dialog.getByRole("button", { name: new RegExp(name) }).first().click();
  await visible(dialog.locator(".ask-review-note"));
  equal(await dialog.locator(".ask-named-tag, .ask-here").count(), 0, "no tag of the page under it");
  // its note is the page under it already: 打開筆記 still closes the dialog
  await dialog.locator(".ask-review-note").getByRole("link", { name: "打開筆記" }).click();
  await eventually(() => dialog.evaluate((el: HTMLDialogElement) => el.open), false, "closed on the note's own page");
}
