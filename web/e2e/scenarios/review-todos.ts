import type { Page } from "playwright-core";
import Database from "better-sqlite3";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { equal, eventually, gone, visible } from "../assert";
import { pressSend } from "../ai-dialog";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { FAKE_REVIEW_NOTE, FAKE_REVIEW_TODOS } from "../fake-agent";
import { keepAiKeys } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;
/** the last day over in Taipei (YYYY-MM-DD), and as a review is named (12/22) */
const lastDay = () => new Date(Date.now() + (8 - 5 - 24) * 3600_000).toISOString().slice(0, 10);
const short = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

/**
 * 回顧結尾勾選待辦 (docs/superpowers/specs/2026-12-30-review-todos-design.md, Task 2): at a review's end the AI offers
 * up to three of what the owner said they want to do. Nothing is on the list until they choose: closed without an
 * answer, the offer waits; the ones left checked are added as reworded, with the review and the article they are from;
 * what was offered and answered is not offered again. The fake AI is fake-agent.ts's reviewAnswer.
 */
export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json() as Promise<any>;
  const day = lastDay();
  const name = `${short(day)} 的回顧`;
  const article = (await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "慢慢讀", body: "慢慢讀反而記得更多。" }) })).id as string;
  equal((await h.api("/api/views", { method: "POST", body: JSON.stringify({ kind: "article", id: article, seconds: 100, reach: 1 }) })).status, 204, "read");
  {
    const noon = Date.parse(`${day}T12:00:00+08:00`);
    const db = new Database(join(h.dataDir, "e2e.db"));
    db.prepare("UPDATE day_views SET day = ?, at = ?, read_at = ?").run(day, noon, noon);
    db.close();
  }
  const listed = async () => ((await json("/api/todos")) as { text: string }[]).map((x) => x.text);

  const page = await h.newPage({ loggedIn: true });
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // (a desktop's at two pixels a point, as a phone's are)
  const shot = async (called: string, p = page) => {
    if (!SHOTS) return;
    await p.waitForTimeout(800);
    const path = `${SHOTS}/review-todos-${called}.png`;
    const size = p.viewportSize()!;
    if (size.width < 800) return void await p.screenshot({ path });
    const cdp = await p.context().newCDPSession(p);
    const { data } = await cdp.send("Page.captureScreenshot", { clip: { x: 0, y: 0, ...size, scale: 2 } });
    writeFileSync(path, Buffer.from(data, "base64"));
  };
  const dialogOf = (p: Page) => p.locator("dialog.ask-dialog");
  const offerOf = (p: Page) => dialogOf(p).getByRole("region", { name: "要把這些加進待辦嗎？" });
  const texts = (p: Page) => offerOf(p).getByRole("textbox").evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value));
  const say = async (p: Page, words: string) => {
    await dialogOf(p).getByRole("textbox", { name: "問題" }).fill(words);
    await pressSend(p);
  };
  /** that day's review, from the list of conversations */
  const openReview = async (p: Page) => {
    await p.getByRole("button", { name: "問 AI" }).click();
    const before = dialogOf(p).getByRole("button", { name: "之前問過的" });
    await visible(dialogOf(p).getByRole("textbox", { name: "問題" }));
    if (await before.isVisible()) await before.click();
    await dialogOf(p).getByRole("button", { name: new RegExp(name) }).first().click();
    await visible(dialogOf(p).getByRole("heading", { name }));
  };

  // 1. the review's end: the note, and under it three to choose from, each with the article it is about; none added yet
  await page.goto(`${h.baseUrl}/inbox/todos`);
  await visible(page.getByText("現在沒有待辦"));
  await page.getByRole("region", { name: "和 AI 一起回顧" }).getByRole("button", { name: "開始回顧" }).click();
  await visible(dialogOf(page).getByText("第 1 題 · 大約還有 2 題"));
  await say(page, "好了，把我想做的事也列出來");
  const offer = offerOf(page);
  await visible(offer);
  await visible(dialogOf(page).locator(".ask-review-note-title", { hasText: FAKE_REVIEW_NOTE.title }));
  equal(await texts(page), FAKE_REVIEW_TODOS, "what was offered");
  await eventually(() => offer.getByText("慢慢讀", { exact: true }).count(), 2, "what two of them are about");
  await visible(offer.getByRole("button", { name: "加入 3 件" }));
  equal(await offer.getByRole("button", { name: "加入 3 件" }).evaluate((b) => b.getBoundingClientRect().bottom <= b.closest(".ask-scroll")!.getBoundingClientRect().bottom), true, "in sight, as the conversation follows its end");
  equal(await listed(), [], "nothing on the list yet");
  await shot("offer");

  // 2. closed without an answer: the list is as it was; on a phone the offer waits
  await dialogOf(page).getByRole("button", { name: "關閉" }).click();
  await visible(page.getByText("現在沒有待辦"));
  equal(await listed(), [], "closed: nothing added");
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await keepAiKeys(h, phone, { claude: FAKE_CLAUDE_KEY });
  await phone.goto(`${h.baseUrl}/inbox`);
  await openReview(phone);
  await visible(offerOf(phone));
  equal(await texts(phone), FAKE_REVIEW_TODOS, "waiting, on the phone too");
  equal(await offerOf(phone).evaluate((el) => el.scrollWidth <= el.clientWidth), true, "fits a phone");
  await offerOf(phone).getByRole("button", { name: "加入 3 件" }).scrollIntoViewIfNeeded();
  await shot("offer-phone", phone);

  // 3. one left out, one reworded: the two are added, and the inbox under the dialog has them
  await openReview(page);
  await offer.getByRole("checkbox", { name: `加入：${FAKE_REVIEW_TODOS[1]}` }).uncheck();
  const first = offer.getByRole("textbox", { name: "第 1 件待辦" });
  await first.fill("把慢慢讀畫成一張圖");
  await first.press("Enter");
  equal(await listed(), [], "Enter adds nothing");
  await shot("chosen");
  await offer.getByRole("button", { name: "加入 2 件" }).click();
  await gone(offer);
  await visible(dialogOf(page).getByText("已加入 2 件待辦。"));
  equal(await listed(), ["把慢慢讀畫成一張圖", FAKE_REVIEW_TODOS[2]], "the two chosen, as reworded");
  await shot("added");
  // the phone still shows it: pressed there, nothing is added twice
  await offerOf(phone).getByRole("button", { name: "加入 3 件" }).click();
  await visible(dialogOf(phone).getByText("已加入 2 件待辦。"));
  equal((await listed()).length, 2, "not twice");
  await phone.close();

  // 4. asked again: what is on the list, and what was turned down, are not offered
  await say(page, "好了，把我想做的事再列一次");
  await eventually(() => dialogOf(page).locator(".ask-message.status-done").count(), 3, "answered");
  await visible(dialogOf(page).getByText("已加入 2 件待辦。"));
  equal(await offer.count(), 0, "offered none of them again");

  // 5. on the list: the review each is from opens, and the article
  await dialogOf(page).getByRole("link", { name: "打開待辦" }).click();
  await eventually(() => dialogOf(page).evaluate((el: HTMLDialogElement) => el.open), false, "the dialog makes way for the list");
  equal(await page.locator(".todo-text").allInnerTexts(), ["把慢慢讀畫成一張圖", FAKE_REVIEW_TODOS[2]], "the list under the dialog has them");
  const card = page.locator(".inbox-item", { hasText: "把慢慢讀畫成一張圖" });
  await visible(card.getByRole("link", { name: "慢慢讀" }));
  await shot("list");
  await card.getByRole("button", { name }).click();
  await visible(dialogOf(page).getByText("已加入 2 件待辦。"));
  await dialogOf(page).getByRole("button", { name: "關閉" }).click();
  await card.getByRole("link", { name: "慢慢讀" }).click();
  await page.waitForURL(new RegExp(`/read/${article}$`));
  equal(errors, [], "no errors on the page");
}
