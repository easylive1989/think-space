import Database from "better-sqlite3";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import { aiDialog } from "../ai-dialog";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { keepAiKeys } from "../fixtures";
import type { Harness } from "../harness";
import { SELECT_TO_LINE_START } from "../keys";

const SHOTS = process.env.E2E_SHOTS;

/**
 * 文章的版本歷史 (docs/superpowers/specs/2026-12-05-article-history-design.md §6): what an article of 文件 said before it
 * was changed is kept (not the steps of one editing session), shown against the article now or as it was, and restored;
 * a restore keeps what it replaced. None for the inbox nor an HTML article; gone with an article purged from the trash.
 * The ten-minute and one-hour rules are the unit tests' (they need a clock this server has not).
 */
type Version = { id: string; at: number; cause: string; title: string; bytes: number };

export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const make = async (title: string, body: string, extra: Record<string, unknown> = {}) =>
    (await json("/api/articles", { method: "POST", body: JSON.stringify({ title, body, ...extra }) })).id as string;
  const stored = async (id: string) => (await json(`/api/articles/${id}`)) as { title: string; body: string; version: number };
  const versions = async (id: string) => ((await json(`/api/articles/${id}/versions`)).versions ?? []) as Version[];
  /** an edit as the owner's editor sends it (the session's cookie) */
  const edit = async (id: string, patch: { title?: string; body?: string }) => {
    const res = await h.api(`/api/articles/${id}`, { method: "PATCH", body: JSON.stringify({ base: (await stored(id)).version, ...patch }) });
    equal(res.status, 200, "the edit is saved");
  };
  const page = await h.newPage({ loggedIn: true });
  const more = (p: Page) => p.locator(".article-top").getByRole("button", { name: "更多動作" });
  const openHistory = async (p: Page, id: string) => {
    await p.goto(`${h.baseUrl}/read/${id}`);
    await more(p).click();
    await p.getByRole("menuitem", { name: "版本歷史…" }).click();
    await p.waitForURL(`${h.baseUrl}/read/${id}?history`);
  };
  const list = (p: Page) => p.getByRole("navigation", { name: "版本清單" });

  // 1. a note changed once: the list has 目前的版本 and what it was before (an article's first version is always kept)
  const other = await make("另一篇", "被提到的那篇");
  const id = await make("慢思考的習慣", `讀完之後，我想把系統二練得更好。\n\n## 先寫下答案\n\n先把直覺寫在紙上。參考 [[${other}|另一篇]]。\n\n舊版才有的獨特字眼`);
  await page.goto(`${h.baseUrl}/read/${id}`);
  await page.locator(".article-top").getByRole("button", { name: "編輯", exact: true }).click();
  const editor = page.locator(".ProseMirror").first();
  // a click or a key before the editor is ready (has the focus and its cursor) is lost (seen on a busy machine): click
  // again until the cursor is in that line
  await eventually(async () => {
    await editor.getByText("舊版才有的獨特字眼").click();
    return editor.evaluate((el: any) => el.contains(document.activeElement) && el.editor.state.selection.$from.parent.textContent === "舊版才有的獨特字眼");
  }, true, "the cursor in the last line");
  // the whole line at once: one Backspace a character could lose a press, leaving part of the old words
  await page.keyboard.press("End");
  await page.keyboard.press(SELECT_TO_LINE_START);
  await page.keyboard.type("新的結尾");
  await eventually(() => editor.evaluate((el: any) => el.editor.state.doc.textContent.includes("舊版才有的獨特字眼")), false, "the old words typed away");
  await page.getByRole("button", { name: "完成" }).click();
  await eventually(async () => (await stored(id)).body.includes("新的結尾"), true, "the edit is on the server");
  equal((await stored(id)).body.includes("舊"), false, "the old words are all gone");
  await openHistory(page, id);
  await visible(list(page).getByRole("button", { name: /目前的版本/ }));
  await visible(list(page).getByRole("button", { name: /最早的版本/ }));
  equal((await versions(id)).length, 1, "one version: what it said before");

  // 2. saved twice more within minutes: the steps in between are not versions
  await edit(id, { body: (await stored(id)).body.replace("新的結尾", "新的結尾，再改一次") });
  await edit(id, { title: "慢思考的三個習慣", body: (await stored(id)).body.replace("練得更好", "當成要練習的肌肉") });
  equal((await versions(id)).length, 1, "still one version");

  // 3. the version against now: what went away since (−, struck through) and what came since (+), the title too; 只看這一版
  // draws it as it was; ↑ ↓ step through the places
  await openHistory(page, id);
  const main = page.locator(".history-main");
  await visible(main.getByText(/從這一版到現在有 \d+ 處不一樣/));
  await visible(main.locator("del.proposal-old").getByText("舊版才有的獨特字眼"));
  await visible(main.locator("ins.proposal-new").getByText("新的結尾，再改一次", { exact: false }));
  await visible(main.locator('[data-place="title"] del.proposal-old').getByText("慢思考的習慣"));
  await visible(main.locator('[data-place="title"] ins.proposal-new').getByText("慢思考的三個習慣"));
  await main.getByRole("button", { name: "下一處" }).click();
  await eventually(() => page.evaluate(() => document.activeElement?.getAttribute("data-place")), "title", "↓ goes to the first place");
  await main.getByRole("button", { name: "下一處" }).click();
  await eventually(async () => (await page.evaluate(() => document.activeElement?.getAttribute("data-place")))?.startsWith("h"), true, "↓ goes on to the body");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/article-history-diff.png` });
  await main.getByRole("tab", { name: "只看這一版" }).click();
  await visible(main.getByRole("heading", { name: "慢思考的習慣", level: 1 }));
  await visible(main.locator(".article-body").getByText("舊版才有的獨特字眼"));
  equal(await main.locator("del.proposal-old").count(), 0, "as it was: nothing struck through");
  await main.getByRole("tab", { name: "和目前比較" }).click();

  // 9. a mention or words only an old version has are not mentioned nor searched
  const mentioning = await json(`/api/articles/${other}/relations`);
  equal(JSON.stringify(mentioning).includes(id), true, "the article mentions it now");
  await edit(id, { body: (await stored(id)).body.replace(/參考 \[\[[^\]]*\]\]。?/, "") });
  equal((await stored(id)).body.includes(other), false, "the mention is taken out");
  equal(JSON.stringify(await json(`/api/articles/${other}/relations`)).includes(id), false, "an old version's mention is no mention");
  equal(JSON.stringify(await json(`/api/search?q=${encodeURIComponent("舊版才有的獨特字眼")}`)).includes(id), false, "an old version's words are not searched");

  // 4. 還原成這一版: asked first; the article is that version's, the list has 還原之前, which brings it back again
  await openHistory(page, id);
  const before = await stored(id);
  await page.locator(".history-bar").getByRole("button", { name: "還原成這一版" }).click();
  const ask = page.getByRole("dialog", { name: "還原成這一版？" });
  await visible(ask.getByText("目前的內容會先留成一個版本", { exact: false }));
  equal(await ask.getByRole("button", { name: "取消" }).evaluate((b) => b === document.activeElement), true, "取消 has the focus");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/article-history-restore.png` });
  await ask.getByRole("button", { name: "還原", exact: true }).click();
  await page.waitForURL(`${h.baseUrl}/read/${id}`);
  await visible(page.getByText(/已還原成 .* 的版本/));
  await visible(page.locator(".article-read").getByRole("heading", { name: "慢思考的習慣", level: 1 }));
  await visible(page.locator(".article-body").getByText("舊版才有的獨特字眼"));
  const after = await versions(id);
  equal([after[0]!.cause, after[0]!.title], ["restore", "慢思考的三個習慣"], "what it replaced is kept: 還原之前");
  await openHistory(page, id);
  await visible(list(page).getByText("還原之前"));
  await list(page).getByRole("button", { name: /還原之前/ }).click();
  await page.locator(".history-bar").getByRole("button", { name: "還原成這一版" }).click();
  await page.getByRole("dialog", { name: "還原成這一版？" }).getByRole("button", { name: "還原", exact: true }).click();
  await page.waitForURL(`${h.baseUrl}/read/${id}`);
  equal([(await stored(id)).title, (await stored(id)).body], [before.title, before.body], "restored back to what it was");

  // 5. changed in another tab meanwhile: refused, nothing written
  await openHistory(page, id);
  await list(page).getByRole("button", { name: /最早的版本/ }).click();
  await visible(page.locator(".history-main del.proposal-old").first());
  await edit(id, { body: `${(await stored(id)).body}\n\n別的分頁加的` });
  const now = await stored(id);
  await page.locator(".history-bar").getByRole("button", { name: "還原成這一版" }).click();
  await page.getByRole("dialog", { name: "還原成這一版？" }).getByRole("button", { name: "還原", exact: true }).click();
  await visible(page.getByRole("alert").getByText("這篇在別的地方改過了", { exact: false }));
  equal((await stored(id)).version, now.version, "nothing restored");

  // 6. AI's proposal applied (問 AI's dialog, on the article): what it replaced is kept (AI 改之前), however soon after the last version
  const ai = await make("給 AI 的", "第一段原本的字。\n\n第二段。");
  await edit(ai, { body: "第一段原本的字。\n\n第二段，我改過。" });
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  await page.goto(`${h.baseUrl}/read/${ai}`);
  const dialog = aiDialog(page);
  await dialog.ask(`幫我改 工具：${JSON.stringify([{ name: "edit_article", input: { edits: [{ old: "第一段原本的字。", new: "第一段被 AI 改過了。" }] } }])}`);
  await dialog.apply.click();
  await dialog.close();
  await eventually(async () => (await stored(ai)).body.startsWith("第一段被 AI"), true, "AI's edit applied");
  equal((await versions(ai)).map((v) => v.cause), ["ai", "edit"], "AI 改之前 is kept");
  await openHistory(page, ai);
  await visible(list(page).getByText("AI 改之前"));

  // 7. moving it, its address: no version
  const folder = (await json("/api/folders", { method: "POST", body: JSON.stringify({ name: "資料夾" }) })).id as string;
  const moved = await make("搬來搬去", "內文");
  await h.api(`/api/articles/${moved}`, { method: "PATCH", body: JSON.stringify({ folderId: folder }) });
  await h.api(`/api/articles/${moved}`, { method: "PATCH", body: JSON.stringify({ sourceUrl: "https://example.com/moved" }) });
  equal((await versions(moved)).length, 0, "no version for a move nor an address");

  // 8. an HTML article and one in the inbox have none (an HTML article's ⋯ has no 版本歷史…: scenario article-html);
  // kept in 文件, its first edit keeps what was clipped
  const htmlId = await make("新聞", "<p>今天的新聞</p>", { format: "html" });
  equal((await h.api(`/api/articles/${htmlId}/versions`)).status, 404, "nor its API");
  const held = (await json("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title: "剪下來的", body: "剪下來的原文" }) })).article.id as string;
  equal((await h.api(`/api/articles/${held}/versions`)).status, 404, "none in the inbox");
  equal((await h.api(`/api/inbox/${held}/keep`, { method: "POST", body: JSON.stringify({ folderId: null }) })).status < 300, true, "kept in 文件");
  await edit(held, { body: "我改過的" });
  const clipped = await versions(held);
  equal(clipped.length, 1, "the clipped words are kept");
  equal((await json(`/api/articles/${held}/versions/${clipped[0]!.id}`)).body, "剪下來的原文", "word for word");

  // 10. to the trash and back: the versions stay; purged: gone with it
  await h.api(`/api/articles/${held}`, { method: "DELETE" });
  await h.api(`/api/trash/${held}/restore`, { method: "POST" });
  equal((await versions(held)).length, 1, "back from the trash with its versions");
  await h.api(`/api/articles/${held}`, { method: "DELETE" });
  await h.api(`/api/trash/${held}`, { method: "DELETE" });
  equal((await h.api(`/api/articles/${held}/versions`)).status, 404, "purged");
  const db = new Database(join(h.dataDir, "e2e.db"), { readonly: true });
  equal(db.prepare("SELECT COUNT(*) AS n FROM article_versions WHERE article_id = ?").get(held), { n: 0 }, "no version left");
  equal(db.prepare("SELECT COUNT(*) AS n FROM article_version_parts WHERE article_id = ?").get(held), { n: 0 }, "no part left");
  db.close();

  // 11. past 30 versions only the newest 30 stay (a restore always keeps one)
  const many = await make("改很多次", "第 0 版");
  await edit(many, { body: "第 1 版" });
  for (let i = 0; i < 32; i++) {
    const [v] = await versions(many);
    const res = await h.api(`/api/articles/${many}/versions/${v!.id}/restore`, { method: "POST", body: JSON.stringify({ base: (await stored(many)).version }) });
    equal(res.status, 200, "restored");
  }
  equal((await versions(many)).length, 30, "30 versions kept");

  // 14. a read-only token reads them and restores none
  const reader = (await json("/api/tokens", { method: "POST", body: JSON.stringify({ name: "唯讀", readOnly: true }) })).token as string;
  const [v] = await versions(many);
  const byReader = (path: string, init: RequestInit = {}) => fetch(`${h.apiUrl}${path}`, { ...init, headers: { authorization: `Bearer ${reader}`, "content-type": "application/json" } });
  equal((await byReader(`/api/articles/${many}/versions/${v!.id}`)).status, 200, "a read-only token reads a version");
  const refused = await byReader(`/api/articles/${many}/versions/${v!.id}/restore`, { method: "POST", body: JSON.stringify({ base: (await stored(many)).version }) });
  equal([refused.status, (await refused.json()).error], [403, "read_only_token"], "and restores none");

  // 13. 同步與備份 says how much the history takes
  await page.goto(`${h.baseUrl}/settings/backup`);
  await visible(page.getByRole("group", { name: "文章的版本歷史" }).getByText(/文章的版本歷史約 [\d.]+ (B|KB|MB)/));

  // 12. a phone: the list, a version, back to the list, and 還原成這一版 at the bottom
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await openHistory(phone, id);
  await visible(list(phone));
  equal(await phone.locator(".history-main").count(), 0, "the list alone first");
  await list(phone).getByRole("button", { name: /最早的版本/ }).click();
  await visible(phone.locator(".history-main del.proposal-old").first());
  equal(await list(phone).count(), 0, "the version alone");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/article-history-phone.png` });
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll");
  await phone.getByRole("button", { name: "回到版本清單" }).click();
  await visible(list(phone));
  await list(phone).getByRole("button", { name: /最早的版本/ }).click();
  await phone.locator(".history-phone-foot").getByRole("button", { name: "還原成這一版" }).click();
  await phone.getByRole("dialog", { name: "還原成這一版？" }).getByRole("button", { name: "還原", exact: true }).click();
  await phone.waitForURL(`${h.baseUrl}/read/${id}`);
  await eventually(async () => (await stored(id)).body.includes("舊版才有的獨特字眼"), true, "restored from a phone");
  await gone(phone.locator(".article-history"));
}
