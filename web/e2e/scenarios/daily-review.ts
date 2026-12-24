import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, visible } from "../assert";
import { makePdf } from "../book-fixtures";
import { uploadEbook } from "../fixtures";
import { exportFromSettings } from "./export";

const SHOTS = process.env.E2E_SHOTS;

/** today in Taipei (YYYY-MM-DD) and its review's title */
const taipeiToday = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
const titleOf = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${"日一二三四五六"[d.getUTCDay()]}）的回顧`;
};

/**
 * 每日回顧 (2026-12-11, docs/superpowers/specs/2026-12-11-daily-review-design.md): what the owner opened is remembered
 * by day; the day's review comes into the inbox under 每日回顧, made here at once (POST /api/daily-review) instead of
 * at 5:00 the next morning. Taipei's day boundary, making it after the server was down and the review not listing
 * itself are the server's unit tests (test/http-daily-review.test.ts).
 */
export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json() as Promise<any>;
  const post = (path: string, body: unknown) => json(path, { method: "POST", body: JSON.stringify(body) });
  const folder = (await post("/api/folders", { name: "讀書" })).id as string;
  const doc = (await post("/api/articles", { title: "系統思考讀書會", body: "第一段", folderId: folder })).id as string;
  const unopened = (await post("/api/articles", { title: "沒打開的文章", body: "x", folderId: folder })).id as string;
  const held = (await post("/api/inbox/articles", { title: "資料一致性模型", body: "一致性", source: "測試" })).article.id as string;
  const skipped = (await post("/api/inbox/articles", { title: "Rust 所有權", body: "所有權", source: "測試" })).article.id as string;
  const kept = (await post("/api/inbox/articles", { title: "SQLite 的好處", body: "單機", source: "測試" })).article.id as string;
  const book = await uploadEbook(h, makePdf({ pages: 4, title: "第五項修練" }), { title: "第五項修練" });
  const board = (await post("/api/spaces", { name: "架構白板" })).id as string;
  const mind = (await post("/api/spaces", { name: "系統思考心智圖", kind: "mindmap" })).id as string;
  await post("/api/highlights", { quote: "結構影響行為。", color: "yellow", source: "第五項修練 p.53" });

  const page = await h.newPage({ loggedIn: true });
  /** opens a page, and waits for it to say it was opened */
  const open = async (p: Page, path: string) => {
    const said = p.waitForResponse((r) => r.url().endsWith("/api/views") && r.request().method() === "POST");
    await p.goto(`${h.baseUrl}${path}`);
    equal((await said).status(), 204, `${path} remembered`);
  };

  // 11. the settings (設定 › 閱讀): on at 05:00 until changed, kept on the server; while off nothing opened is remembered
  const settings = async () => json("/api/settings/review");
  await page.goto(`${h.baseUrl}/settings/reading`);
  const section = page.getByRole("region", { name: "每日回顧" });
  const on = section.getByRole("checkbox", { name: /每天產生回顧/ });
  const hour = section.getByRole("combobox", { name: "產生的時間" });
  await visible(on);
  await eventually(() => on.isChecked(), true, "on by default");
  equal(await hour.inputValue(), "5", "at 05:00 by default");
  await visible(section.getByText("現在是每天 05:00 產生前一天的。"));
  await on.uncheck();
  await eventually(async () => (await settings()).enabled, false, "turned off on the server");
  await visible(section.getByText("關掉時不產生回顧，也不再記錄打開過的東西。"));
  equal(await hour.isDisabled(), true, "no time while off");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/daily-review-settings-off.png` });
  await page.reload();
  await visible(on);
  await eventually(() => on.isChecked(), false, "still off after reloading");
  await open(page, `/read/${unopened}`); // not remembered: four articles read stays at four
  await page.goto(`${h.baseUrl}/settings/reading`);
  await on.check();
  await hour.selectOption("21");
  await eventually(async () => settings(), { enabled: true, hour: 21, invite: true }, "an evening hour saved");
  await visible(section.getByText("現在是每天 21:00 產生當天的（21:00 以後打開的算進隔天）。"));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/daily-review-settings.png` });
  const phoneSettings = await h.newPage({ loggedIn: true, device: "phone" });
  await phoneSettings.goto(`${h.baseUrl}/settings/reading`);
  const phoneHour = phoneSettings.getByRole("region", { name: "每日回顧" }).getByRole("combobox", { name: "產生的時間" });
  await visible(phoneHour);
  await eventually(() => phoneHour.inputValue(), "21", "the same on another device");
  if (SHOTS) await phoneSettings.screenshot({ path: `${SHOTS}/daily-review-settings-phone.png` });
  await phoneSettings.close();
  await hour.selectOption("5"); // back to the morning: today's review below is of the whole Taipei day
  await eventually(async () => settings(), { enabled: true, hour: 5, invite: true }, "back to 05:00");

  // 1. what is opened is remembered, once a day: articles of 文件 and the inbox, a book, a free board and a mind map
  await open(page, `/read/${doc}`);
  await open(page, `/read/${doc}`);
  await open(page, `/inbox/read/${held}`);
  await open(page, `/inbox/read/${skipped}`);
  await open(page, `/inbox/read/${kept}`);
  await open(page, `/books/${book.id}`);
  await open(page, `/s/${board}`);
  await open(page, `/s/${mind}`);
  const act = async (path: string, body: unknown) => equal((await h.api(path, { method: "POST", body: JSON.stringify(body) })).ok, true, path);
  await act(`/api/inbox/${skipped}/skip`, {});
  await act(`/api/inbox/${kept}/keep`, { folderId: folder });
  // 2. a note written today
  const note = (await post("/api/articles", { title: "讀書會筆記", body: "今天的想法" })).id as string;

  // 6. a day with nothing makes no review
  equal(await post("/api/daily-review", { day: "2020-01-01" }), { articleId: null, made: true }, "nothing that day: no review");

  const today = taipeiToday();
  const made = await post("/api/daily-review", { day: today });
  equal(made.made, true, "the review made");
  const review = made.articleId as string;
  // 7. made once: asked again, the same one
  equal(await post("/api/daily-review", { day: today }), { articleId: review, made: false }, "made once");

  // 3. in the inbox under 每日回顧
  await page.goto(`${h.baseUrl}/inbox`);
  const side = page.getByRole("navigation", { name: "訂閱" });
  await visible(side.getByRole("link", { name: /每日回顧/ }));
  // above 存網址 (2026-12-16)
  const names = await side.locator(".inbox-side-name").allTextContents();
  equal(names.indexOf("每日回顧") < names.indexOf("存網址") && names.indexOf("每日回顧") >= 0, true, "每日回顧 above 存網址");
  await side.getByRole("link", { name: /每日回顧/ }).click();
  const item = page.locator(".inbox-item", { hasText: titleOf(today) });
  await visible(item);
  equal(await page.locator(".inbox-item").count(), 1, "one review");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/daily-review-inbox.png` });
  await item.getByRole("button", { name: "閱讀", exact: true }).click();
  await page.waitForURL(new RegExp(`/inbox/read/${review}`));
  const body = page.locator(".article-read");
  await visible(body.getByText("讀了 4 篇文章、1 本書，開了 2 個白板，畫了 1 條線，寫了 3 篇筆記。"));
  const text = await body.innerText();
  equal(text.match(/系統思考讀書會 · 文件 › 讀書/g)?.length, 1, "an article opened twice is listed once");
  // (沒打開的文章 is a note written today: listed there, not with what was read)
  equal(text.includes("讀過的文章（2）"), true, "two read in 文件");
  equal(text.includes("收件匣讀過的（2）"), true, "two read in the inbox, a section of their own after 文件's");
  equal(text.indexOf("收件匣讀過的") > text.indexOf("讀過的文章") && text.indexOf("收件匣讀過的") < text.indexOf("書（1）"), true, "between 讀過的文章 and 書");
  equal(text.includes("沒打開的文章 · 新增"), true, "a note made today, not opened");
  // 4. where each inbox article is now
  equal(/資料一致性模型 · 還在收件匣，還剩 30 天/.test(text), true, `still in the inbox: ${text}`);
  equal(/Rust 所有權 · 已略過/.test(text), true, "skipped");
  equal(/SQLite 的好處 · 文件 › 讀書 已放到文件/.test(text), true, "kept");
  for (const words of ["系統思考讀書會 · 文件 › 讀書", "第五項修練", "架構白板 · 自由白板", "系統思考心智圖 · 心智圖", "結構影響行為。", "讀書會筆記 · 新增"]) {
    equal(text.includes(words), true, `lists ${words}`);
  }
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/daily-review-read.png`, fullPage: true });

  // each opens what it is
  const follow = async (name: string, url: RegExp) => {
    await page.goto(`${h.baseUrl}/inbox/read/${review}`);
    const link = body.locator("a", { hasText: new RegExp(`^${name}$`) }).first();
    await visible(link);
    await link.click();
    await page.waitForURL(url);
  };
  await follow("系統思考讀書會", new RegExp(`/read/${doc}`));
  await follow("資料一致性模型", new RegExp(`/inbox/read/${held}$`));
  await follow("第五項修練", new RegExp(`/books/${book.id}`));
  await follow("架構白板", new RegExp(`/s/${board}`));
  await follow("讀書會筆記", new RegExp(`/read/${note}`));

  // 10. on a phone: read in the inbox, the bar at the bottom, the links open
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/inbox/read/${review}`);
  const phoneBody = phone.locator(".article-read");
  await visible(phoneBody.locator("a", { hasText: "資料一致性模型" }));
  await visible(phone.getByRole("button", { name: /放到文件/ }).last());
  await visible(phone.getByRole("button", { name: "略過", exact: true }).last());
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/daily-review-phone.png` });
  await phoneBody.locator("a", { hasText: "資料一致性模型" }).click();
  await phone.waitForURL(new RegExp(`/inbox/read/${held}$`));

  // 5. kept in 文件, it mentions what it lists: their 被提到 has it
  await act(`/api/inbox/${review}/keep`, { folderId: null });
  await eventually(async () => (await json(`/api/articles/${doc}/relations`)).mentionedBy.some((s: { id: string }) => s.id === review), true, "the article's 被提到 lists the review");
  await eventually(async () => (await json(`/api/books/${book.id}/relations`)).mentionedBy.some((s: { id: string }) => s.id === review), true, "the book's 被提到 lists the review");

  // the export: the review kept in 文件 is an article like any other; what was opened is not in it
  const { files } = await exportFromSettings(page, h.baseUrl);
  const exported = Object.entries(files).find(([path]) => path.startsWith("文章/未分類/") && path.includes("的回顧"));
  equal(exported?.[1].includes("資料一致性模型"), true, "the review exported as an article");
  equal(Object.values(files).some((text) => text.includes("day_views") || text.includes("dayViews")), false, "what was opened is not exported");
}
