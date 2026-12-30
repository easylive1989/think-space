import type { Page } from "playwright-core";
import Database from "better-sqlite3";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { equal, eventually, gone, visible } from "../assert";
import { pressSend } from "../ai-dialog";
import { FAKE_TODO_STEP } from "../fake-agent";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { keepAiKeys } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;
const TEXT = "比較兩篇文章怎麼說專心";
const FIRST = `我想做這件事：${TEXT}。先幫我拆出第一步。`;
const STEP = FAKE_TODO_STEP.split("\n")[0]!;

/**
 * 和 AI 一起做 (docs/superpowers/specs/2026-12-30-review-todos-design.md, Task 4): a todo opened in 問 AI with its first
 * message written and not sent, a note kept from it on the todo, gone on with in the same conversation, and done from it.
 */
export async function run(h: Harness) {
  const post = async (path: string, body: unknown) => (await h.api(path, { method: "POST", body: JSON.stringify(body) })).json() as Promise<any>;
  const get = async (path: string) => (await h.api(path)).json() as Promise<any>;
  const source = (await post("/api/articles", { title: "慢慢讀", body: "慢慢讀反而記得更多。" })).id as string;
  const todo = (await post("/api/todos", { text: TEXT })).id as string;
  // (taken from a review in real life: what it was about goes with it)
  {
    const db = new Database(join(h.dataDir, "e2e.db"));
    db.prepare("UPDATE todos SET source_id = ? WHERE id = ?").run(source, todo);
    db.close();
  }
  const errors: string[] = [];
  // (a desktop's at two pixels a point, as a phone's are)
  const shot = async (called: string, p: Page) => {
    if (!SHOTS) return;
    await p.waitForTimeout(800);
    const path = `${SHOTS}/todo-work-${called}.png`;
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
  const card = (p: Page) => p.locator(".todo-list > li", { hasText: TEXT });
  const dialogOf = (p: Page) => p.locator("dialog.ask-dialog");
  const box = (p: Page) => dialogOf(p).getByRole("textbox", { name: "問題" });
  const bar = (p: Page) => dialogOf(p).getByRole("region", { name: "待辦" });
  const close = (p: Page) => dialogOf(p).getByRole("button", { name: "關閉" }).click();
  const threads = async () => ((await get("/api/ask/ai/threads")).threads as unknown[]).length;

  // a question typed before and not sent
  const page = await opened();
  await page.locator(".ask-fab").click();
  await box(page).fill("之前打到一半的問題");
  await close(page);

  // 1. the first message is written, with what the todo is about; nothing is sent
  await card(page).getByRole("button", { name: "和 AI 一起做" }).click();
  await eventually(() => box(page).inputValue(), FIRST, "the first message is written");
  await visible(dialogOf(page).locator(".ask-named-tag", { hasText: "慢慢讀" }));
  equal(await threads(), 0, "nothing sent yet");
  await gone(bar(page));
  await shot("start", page);

  // 2. sent as it is: the todo stays over the conversation, and what was typed before is back in the box
  await pressSend(page);
  await visible(dialogOf(page).getByText(STEP));
  await visible(bar(page).getByText(TEXT));
  equal(await box(page).inputValue(), "之前打到一半的問題", "the question typed before is back");
  await visible(dialogOf(page).locator(".ask-thread-row", { hasText: "待辦" }).getByText(TEXT, { exact: true }));

  // 3. a note kept from the answer is on the todo too
  await dialogOf(page).getByRole("button", { name: "存成筆記" }).click();
  await visible(dialogOf(page).getByText("已存到文件，也附在這件待辦上"));
  await shot("work", page);
  const [kept] = await get("/api/todos");
  equal([kept.noteIds?.length, kept.version], [1, 1], "the note is on it, which is no change of it");
  const note = (await get(`/api/articles/${kept.noteIds[0]}`)).title as string;
  equal(note, TEXT, "called what the todo says");
  await close(page);
  await visible(card(page).getByText("做到一半"));
  await visible(card(page).getByRole("link", { name: note }));
  await visible(card(page).getByRole("link", { name: "慢慢讀" }));
  await shot("halfway", page);

  // 4. 接著做 on another device: the same conversation
  const phone = await opened("phone");
  await card(phone).getByRole("button", { name: "接著做" }).click();
  await visible(dialogOf(phone).getByText(STEP));
  await visible(bar(phone).getByText("正在做的待辦"));
  equal(await dialogOf(phone).evaluate((el) => el.scrollWidth <= el.clientWidth), true, "fits a phone");
  await shot("resume-phone", phone);
  await box(phone).fill("挑好了，再來呢");
  await pressSend(phone);
  await eventually(async () => (await get(`/api/ask/ai/threads/${kept.threadId}`)).jobs.length, 2, "goes on in the same conversation");
  equal(await threads(), 1, "no other conversation");
  await phone.close();

  // 5. done from the conversation: under 已結束, and back with 復原
  await card(page).getByRole("button", { name: "接著做" }).click();
  await bar(page).getByRole("button", { name: "做完了" }).click();
  await bar(page).getByRole("button", { name: "復原" }).click();
  await bar(page).getByRole("button", { name: "做完了" }).click();
  await visible(bar(page).getByRole("button", { name: "復原" }));
  await shot("done", page);
  await close(page);
  await visible(page.getByText("現在沒有待辦"));
  await page.getByRole("link", { name: "已結束" }).click();
  await visible(card(page).getByRole("link", { name: note }));
  equal((await get("/api/todos?state=ended")).map((x: { text: string }) => x.text), [TEXT], "ended");
  // a new question is on no todo
  await page.locator(".ask-fab").click();
  await dialogOf(page).getByRole("button", { name: "＋ 新問題" }).click();
  await gone(bar(page));
  equal(errors, [], "no errors on the page");
}
