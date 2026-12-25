import type { Page } from "playwright-core";
import Database from "better-sqlite3";
import { join } from "node:path";
import { equal, eventually, visible } from "../assert";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { makePdf } from "../book-fixtures";
import { keepAiKeys, uploadEbook } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** the last day over in Taipei (YYYY-MM-DD; until 5:00 still the one before yesterday) */
const lastDay = () => new Date(Date.now() + (8 - 5 - 24) * 3600_000).toISOString().slice(0, 10);
const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

/**
 * 和 AI 一起回顧 goes over only what was really read (2026-12-25, docs/superpowers/specs/2026-12-25-review-only-read-design.md):
 * the page's clock is run on instead of waiting. Where each threshold lies is the server's unit tests
 * (test/domain/reading.test.ts), idling and saying again the page's (web/test/reading-meter.test.ts).
 */
export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json() as Promise<any>;
  const post = (path: string, body: unknown) => json(path, { method: "POST", body: JSON.stringify(body) });
  // 1500 characters: three minutes to read, of which 72 seconds are asked for
  const long = Array.from({ length: 50 }, () => "慢慢讀反而記得更多，讀得快的時候常常只是眼睛掃過去而已呢。").join("\n\n");
  // from the web, so none is a note written that day
  const article = async (title: string) =>
    (await post("/api/articles", { title, body: long, sourceUrl: `https://example.com/${encodeURIComponent(title)}` })).id as string;
  const board = async (name: string, kind?: string) => (await post("/api/spaces", { name, ...(kind ? { kind } : {}) })).id as string;

  const page = await h.newPage({ loggedIn: true });
  await page.clock.install();
  const shown = {
    article: (p: Page) => p.locator(".article-read .article-body p").first(),
    book: (p: Page) => p.locator(".pdf-container .page").first(),
    board: (p: Page) => p.locator(".mind-node.centre"),
  };
  const open = async (kind: keyof typeof shown, id: string) => {
    await page.goto(`${h.baseUrl}/${{ article: "read", book: "books", board: "s" }[kind]}/${id}`);
    await visible(shown[kind](page));
  };
  const seconds = (n: number) => page.clock.runFor(n * 1000);
  const scrollTo = (share: number) =>
    page.locator(".reader-main").evaluate((el, s) => { el.scrollTop = (el.scrollHeight - el.clientHeight) * s; }, share);
  /** the page left, once what it says as it goes has been taken in */
  const leave = async () => {
    const said = page.waitForResponse((r) => r.url().endsWith("/api/views"), { timeout: 10_000 });
    await page.locator(".app-ribbon").getByRole("link", { name: "收件匣" }).click();
    equal((await said).status(), 204, "said as it is left");
  };
  /** what was opened and highlighted until now, moved to the last day over: the day that is asked about */
  const moveToLastDay = () => {
    const db = new Database(join(h.dataDir, "e2e.db"));
    const noon = Date.parse(`${lastDay()}T12:00:00+08:00`);
    db.prepare("UPDATE day_views SET day = ?, at = ? WHERE day = ?").run(lastDay(), noon, today());
    db.prepare("UPDATE highlights SET created_at = ?").run(noon);
    db.close();
  };

  // 1. opened and left
  const glanced = await article("只是點開");
  await open("article", glanced);
  await seconds(3);
  await leave();
  // 3. long enough, but never scrolled down
  const unscrolled = await article("沒往下捲");
  await open("article", unscrolled);
  await page.mouse.move(700, 400);
  await seconds(90);
  await leave();
  // 5. most of the time in another tab
  const behind = await article("放在背景");
  await open("article", behind);
  await scrollTo(1);
  await seconds(5);
  const visibility = (state: string) => page.evaluate((s) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: s });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  await visibility("hidden");
  await seconds(300);
  await visibility("visible");
  await seconds(3);
  await leave();
  // 7. a book whose pages were not turned; 8. a board looked at in passing
  const still = await uploadEbook(h, makePdf({ pages: 4, title: "沒翻頁的書" }), { title: "沒翻頁的書" });
  await open("book", still.id);
  await seconds(100);
  await leave();
  const passed = await board("瞄一眼的白板", "mindmap");
  await open("board", passed);
  await seconds(5);
  await leave();

  // 9. a day of things only opened: not asked about
  moveToLastDay();
  equal(await json("/api/review/invite"), { invite: null }, "nothing read: nothing to go over");

  // 2. long enough, and scrolled down
  const read = await article("真的看完");
  await open("article", read);
  await seconds(40);
  await scrollTo(1);
  await seconds(40);
  await leave();
  // 4. in two goes
  const twice = await article("分兩次看完");
  await open("article", twice);
  await scrollTo(0.4);
  await seconds(40);
  await leave();
  await open("article", twice);
  await scrollTo(1);
  await seconds(40);
  await leave();
  // 6. left at once, but with a passage highlighted
  const marked = await article("畫了一條線");
  await open("article", marked);
  await seconds(3);
  await post("/api/highlights", {
    quote: "慢慢讀反而記得更多", color: "yellow", doc: { kind: "article", id: marked },
    locator: { kind: "article", start: 0, prefix: "", suffix: "，" }, where: "",
  });
  await leave();
  // 7. a book read on
  const turned = await uploadEbook(h, makePdf({ pages: 5, title: "往後讀的書" }), { title: "往後讀的書" });
  await open("book", turned.id);
  await seconds(5);
  await page.locator(".pdf-container").evaluate((c) => { c.scrollTop = c.scrollHeight / 2; });
  await seconds(70);
  await leave();
  // 8. a board changed, though not for long
  const changed = await board("改過的白板", "mindmap");
  await open("board", changed);
  await seconds(3);
  await page.locator(".mind-node.centre").click();
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => !!document.activeElement?.closest(".mind-editor .tiptap"));
  await page.keyboard.type("新的想法");
  // left before it is saved: the change is saved as the page goes, and counts
  const saved = page.waitForResponse((r) => r.url().endsWith("/elements") && r.request().method() === "PUT");
  const said = page.waitForRequest((r) => r.url().endsWith("/api/views") && r.postDataJSON().edited === true);
  await page.keyboard.press("Enter");
  await page.locator(".app-ribbon").getByRole("link", { name: "收件匣" }).click();
  equal((await saved).status(), 200, "the board saved");
  equal((await (await said).response())?.status(), 204, "said to be changed");

  moveToLastDay();
  const { invite } = await json("/api/review/invite");
  equal(invite, { day: lastDay(), counts: { articles: 3, books: 1, spaces: 1, highlights: 1, notes: 0 } }, "only what was read is counted");

  // …and is what the AI is given
  const asking = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, asking, { claude: FAKE_CLAUDE_KEY });
  await asking.goto(`${h.baseUrl}/inbox`);
  const bubble = asking.getByRole("region", { name: "和 AI 一起回顧" });
  await visible(bubble.getByText(/讀了 3 篇文章、翻了 1 本書、開了 1 個白板、畫了 1 條線/));
  if (SHOTS) await asking.screenshot({ path: `${SHOTS}/review-read-invite.png` });
  await bubble.getByRole("button", { name: "開始回顧" }).click();
  await visible(asking.locator("dialog.ask-dialog").getByText(/畫它的時候想到什麼？/));
  if (SHOTS) await asking.screenshot({ path: `${SHOTS}/review-read-chat.png` });
  const given = JSON.stringify(h.claude.requests.at(-1).messages);
  for (const title of ["真的看完", "分兩次看完", "畫了一條線", "往後讀的書", "改過的白板"]) equal(given.includes(title), true, `the AI is given ${title}`);
  for (const title of ["只是點開", "沒往下捲", "放在背景", "沒翻頁的書", "瞄一眼的白板"]) equal(given.includes(title), false, `the AI is not given ${title}`);
  await eventually(() => asking.locator("dialog.ask-dialog .ask-message").count(), 1, "one message");
}
