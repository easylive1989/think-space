import type { Locator, Page } from "playwright-core";
import Database from "better-sqlite3";
import { join } from "node:path";
import { equal, eventually, gone, visible } from "../assert";
import { pressSend } from "../ai-dialog";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { keepAiKeys } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** the last day over in Taipei (YYYY-MM-DD; until 5:00 still the one before yesterday) */
const lastDay = () => new Date(Date.now() + (8 - 5 - 24) * 3600_000).toISOString().slice(0, 10);

/** an answer longer than the dialog, whose last line is `end` */
const long = (end: string) => [...Array.from({ length: 30 }, (_, i) => `第 ${i + 1} 段：慢慢讀反而記得更多。`), end].join("\\n\\n");
const ask = (words: string, end: string, steps = 1) =>
  `${words} 工具：${JSON.stringify(Array.from({ length: steps }, () => ({ name: "day_activity", input: {} })))}\n回答：${long(end)}`;

/**
 * 問 AI's conversation keeps its end in sight as the AI answers (docs/adr/0120-ask-follows-the-answer.md), here while going over a
 * day with it: a long answer, and what comes under it after; not while the owner has scrolled up to read, until they
 * say something again. A conversation opened again is read from its top.
 */
export async function run(h: Harness) {
  await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "慢慢讀", body: "慢慢讀反而記得更多。" }) });
  const day = lastDay();
  const db = new Database(join(h.dataDir, "e2e.db"));
  const noon = Date.parse(`${day}T12:00:00+08:00`);
  db.prepare("UPDATE articles SET created_at = ?, updated_at = ?").run(noon, noon);
  db.close();

  const parts = (page: Page) => {
    const dialog = page.locator("dialog.ask-dialog");
    const scroller = dialog.locator(".ask-scroll");
    return {
      dialog, scroller, box: dialog.getByRole("textbox", { name: "問題" }),
      quick: dialog.getByRole("group", { name: "快速回覆" }),
      /** how far the end is below what is shown */
      below: () => scroller.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight)),
      top: () => scroller.evaluate((el) => Math.round(el.scrollTop)),
    };
  };
  const inSight = async (what: Locator, scroller: Locator) => {
    const [a, b] = await Promise.all([what.boundingBox(), scroller.boundingBox()]);
    return !!a && !!b && a.y >= b.y - 1 && a.y + a.height <= b.y + b.height + 1;
  };
  const start = async (page: Page) => {
    await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
    await page.goto(`${h.baseUrl}/inbox`);
    await page.getByRole("region", { name: "和 AI 一起回顧" }).getByRole("button", { name: "開始回顧" }).click();
    await visible(parts(page).quick);
  };

  for (const device of ["desktop", "phone"] as const) {
    const said = (what: string) => `${device}: ${what}`;
    const page = await h.newPage({ loggedIn: true, ...(device === "phone" ? { device } : {}) });
    await start(page);
    const { dialog, scroller, box, quick, below, top } = parts(page);

    // 1. a long answer: its end is in sight, above the quick replies that come under it
    await box.fill(ask("說長一點。", `${device} 第一個結尾`));
    await pressSend(page);
    const first = dialog.locator(".ask-reply p", { hasText: `${device} 第一個結尾` });
    await visible(first);
    await visible(quick);
    if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/ask-follow-${device}.png` }); }
    await eventually(below, 0, said("the end of a long answer"));
    equal(await top() > 200, true, said("there was something to scroll"));
    equal(await inSight(first, scroller), true, said("the answer's last line in sight"));

    // 2. scrolled up to read while it answers: left where it is
    await box.fill(ask("等一下，再說一次。", `${device} 第二個結尾`, 2));
    await pressSend(page);
    await visible(dialog.locator(".ask-running"));
    await eventually(below, 0, said("what was just said is in sight"));
    await scroller.hover();
    await scroller.evaluate((el) => { el.scrollTop -= 400; });
    await page.waitForTimeout(100);
    const reading = await top();
    await visible(dialog.locator(".ask-reply p", { hasText: `${device} 第二個結尾` }), 20_000);
    await visible(quick);
    await page.waitForTimeout(300);
    equal(await top(), reading, said("scrolled up to read: it stays"));

    // 3. saying something again goes back to the end, also with a quick reply
    await quick.getByRole("button", { name: "跳過這題" }).click();
    await eventually(() => dialog.locator(".ask-running").count(), 0, said("answered"));
    await visible(quick);
    await eventually(below, 0, said("said something: the end again"));

    // 4. opening what the last answer looked at does not push it away
    await box.fill(ask("看看做了什麼。", "好", 3).replace(/回答：.*/, "回答：好"));
    await pressSend(page);
    await visible(dialog.locator(".ask-message").last().locator(".ask-reply", { hasText: "好" }));
    await visible(quick);
    await eventually(below, 0, said("a short answer"));
    const before = await top();
    await dialog.locator(".ask-message").last().locator("details.ask-steps summary").click();
    await page.waitForTimeout(300);
    equal(await top(), before, said("opened in place"));
    await page.close();
  }

  // 5. the conversation opened again is read from its top
  const again = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, again, { claude: FAKE_CLAUDE_KEY });
  await again.goto(`${h.baseUrl}/inbox`);
  await again.getByRole("region", { name: "和 AI 一起回顧" }).getByRole("button", { name: "開始回顧" }).click();
  const { dialog, top } = parts(again);
  await visible(dialog.locator(".ask-reply"));
  await gone(dialog.locator(".loading"));
  await again.waitForTimeout(500);
  equal(await top(), 0, "opened at its top");
  await again.close();
}
