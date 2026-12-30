import type { Page } from "playwright-core";
import Database from "better-sqlite3";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { equal, eventually, gone, visible } from "../assert";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { keepAiKeys } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;
/** the last day over in Taipei (YYYY-MM-DD) */
const lastDay = () => new Date(Date.now() + (8 - 5 - 24) * 3600_000).toISOString().slice(0, 10);
const DAY_MS = 86400_000;

/**
 * 回顧開場先問舊的待辦 (docs/superpowers/specs/2026-12-30-review-todos-design.md, Task 3): the invitation says how many
 * there are; the review asks first about one or two (one put off for over a month: whether it is still wanted), and
 * what the owner presses, not what the AI makes of their words, is what the list has. Which ones are picked and when
 * they are asked about again are the server's unit tests (test/http-review-chat.test.ts).
 */
export async function run(h: Harness) {
  const post = async (path: string, body: unknown) => (await h.api(path, { method: "POST", body: JSON.stringify(body) })).json() as Promise<any>;
  const day = lastDay();
  const article = (await post("/api/articles", { title: "慢慢讀", body: "慢慢讀反而記得更多。" })).id as string;
  equal((await h.api("/api/views", { method: "POST", body: JSON.stringify({ kind: "article", id: article, seconds: 100, reach: 1 }) })).status, 204, "read");
  const stale = (await post("/api/todos", { text: "把書架重新分類" })).id as string;
  const recent = (await post("/api/todos", { text: "關掉手機的通知一個星期" })).id as string;
  await post("/api/todos", { text: "剛剛才想到的事" });
  {
    const noon = Date.parse(`${day}T12:00:00+08:00`);
    const db = new Database(join(h.dataDir, "e2e.db"));
    db.prepare("UPDATE day_views SET day = ?, at = ?, read_at = ?").run(day, noon, noon);
    const age = db.prepare("UPDATE todos SET created_at = ? WHERE id = ?");
    age.run(Date.now() - 40 * DAY_MS, stale);
    age.run(Date.now() - 2 * DAY_MS, recent);
    db.close();
  }
  const listed = async (state = "") => ((await (await h.api(`/api/todos${state}`)).json()) as { text: string }[]).map((x) => x.text);
  const errors: string[] = [];
  // (a desktop's at two pixels a point, as a phone's are)
  const shot = async (called: string, p: Page) => {
    if (!SHOTS) return;
    await p.waitForTimeout(800);
    const path = `${SHOTS}/review-asks-${called}.png`;
    const size = p.viewportSize()!;
    if (size.width < 800) return void await p.screenshot({ path });
    const cdp = await p.context().newCDPSession(p);
    const { data } = await cdp.send("Page.captureScreenshot", { clip: { x: 0, y: 0, ...size, scale: 2 } });
    writeFileSync(path, Buffer.from(data, "base64"));
  };
  const opened = async (device?: "phone") => {
    const p = await h.newPage({ loggedIn: true, ...(device ? { device } : {}) });
    p.on("pageerror", (e) => errors.push(String(e)));
    await keepAiKeys(h, p, { claude: FAKE_CLAUDE_KEY });
    await p.goto(`${h.baseUrl}/inbox/todos`);
    return p;
  };
  const invitation = (p: Page) => p.getByRole("region", { name: "和 AI 一起回顧" });
  const dialogOf = (p: Page) => p.locator("dialog.ask-dialog");
  const askOf = (p: Page, text: string) => dialogOf(p).locator(".ask-review-asks > li", { hasText: text });

  // 1. the invitation says how many there are, on a phone too
  const page = await opened();
  await visible(invitation(page).getByText("還有 3 件待辦，會先問其中一兩件。"));
  await shot("invite", page);
  const phone = await opened("phone");
  await visible(invitation(phone).getByText("還有 3 件待辦，會先問其中一兩件。"));
  await shot("invite-phone", phone);

  // 2. the first question is about the two old ones, not the one just added; the one put off is asked whether it is wanted
  await invitation(page).getByRole("button", { name: "開始回顧" }).click();
  await visible(dialogOf(page).getByText("「把書架重新分類」放了一陣子，還想做嗎？「關掉手機的通知一個星期」做了嗎？"));
  await visible(askOf(page, "把書架重新分類").getByRole("button", { name: "不做了" }));
  equal(await dialogOf(page).locator(".ask-review-asks > li").count(), 2, "two asked about");
  equal((await listed()).length, 3, "asking changes nothing");
  await shot("start", page);

  // 3. on the phone the same two; one answered there is what the desktop is told of
  await invitation(phone).getByRole("button", { name: "開始回顧" }).click();
  await visible(askOf(phone, "關掉手機的通知一個星期").getByRole("button", { name: "做完了" }));
  equal(await dialogOf(phone).evaluate((el) => el.scrollWidth <= el.clientWidth), true, "fits a phone");
  await shot("start-phone", phone);
  await askOf(phone, "關掉手機的通知一個星期").getByRole("button", { name: "做完了" }).click();
  await visible(dialogOf(phone).getByText("做完了：關掉手機的通知一個星期"));
  equal(await listed("?state=ended"), ["關掉手機的通知一個星期"], "ended");
  await askOf(page, "關掉手機的通知一個星期").getByRole("button", { name: "不做了" }).click();
  await visible(askOf(page, "關掉手機的通知一個星期").getByRole("alert"));
  await visible(dialogOf(page).getByText("做完了：關掉手機的通知一個星期"));
  await phone.close();

  // 4. dropped by mistake, back again: still to do, and on the list under the dialog
  await askOf(page, "把書架重新分類").getByRole("button", { name: "不做了" }).click();
  await visible(dialogOf(page).getByText("不做了：把書架重新分類"));
  equal(await listed(), ["剛剛才想到的事"], "dropped");
  await askOf(page, "把書架重新分類").getByRole("button", { name: "復原" }).click();
  await visible(dialogOf(page).getByText("還要做：把書架重新分類"));
  await shot("answered", page);
  await dialogOf(page).getByRole("button", { name: "關閉" }).click();
  await eventually(() => page.locator(".todo-text").allInnerTexts(), ["剛剛才想到的事", "把書架重新分類"], "the list has what was said");

  // 5. 已結束 has the one done; the review begun, the invitation speaks of no todos
  await page.getByRole("link", { name: "已結束" }).click();
  await visible(page.locator(".todo-text", { hasText: "關掉手機的通知一個星期" }));
  await page.goto(`${h.baseUrl}/inbox`);
  await visible(invitation(page));
  await gone(invitation(page).getByText(/件待辦/));
  equal(errors, [], "no errors on the page");
}
