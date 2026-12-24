import Database from "better-sqlite3";
import { join } from "node:path";
import sharp from "sharp";
import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, putElements, uploadImage } from "../fixtures";

/**
 * 垃圾桶 (docs/superpowers/specs/2026-12-03-trash-design.md §7): deleted articles and boards stay 30 days, are restored
 * where they were, and are removed for good, with the files only they used, when asked or after the 30 days.
 */
const DAY = 24 * 3600_000;
const SHOTS = process.env.E2E_SHOTS;
const json = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });

async function article(h: Harness, title: string, body: string, folderId?: string): Promise<string> {
  const res = await h.api("/api/articles", json({ title, body, ...(folderId ? { folderId } : {}) }));
  if (!res.ok) throw new Error(`article: ${res.status} ${await res.text()}`);
  return (await res.json()).id;
}
const folder = async (h: Harness, name: string): Promise<string> => (await (await h.api("/api/folders", json({ name }))).json()).id;
const del = (h: Harness, path: string) => h.api(path, { method: "DELETE" });
const searchHits = async (h: Harness, q: string) => JSON.stringify(await (await h.api(`/api/search?q=${encodeURIComponent(q)}`)).json());
const png = (color: string) => sharp({ create: { width: 40, height: 30, channels: 3, background: color } }).png().toBuffer();

const row = (page: Page, title: string) => page.locator(".trash-row", { hasText: title });
async function openTrash(page: Page, h: Harness) {
  await page.goto(`${h.baseUrl}/settings/trash`);
  await visible(page.getByRole("heading", { name: "垃圾桶", level: 2 }));
}

export async function run(h: Harness) {
  const page = await h.newPage({ loggedIn: true });

  // 1. an article deleted is in the trash with 還剩 30 天; the tree and search have it no more
  const notes = await folder(h, "讀書筆記");
  const A = await article(h, "原子習慣", "每天進步一點點的獨特字眼", notes);
  const B = await article(h, "提到它的", `見 [[${A}|原子習慣]]`);
  await page.goto(`${h.baseUrl}/read/${A}`);
  await visible(page.getByRole("heading", { name: "原子習慣", level: 1 }));
  page.once("dialog", (d) => { equal(d.message().includes("垃圾桶"), true, "the confirm says it goes to the trash"); void d.accept(); });
  await page.getByRole("button", { name: "更多動作" }).click();
  await page.getByRole("menuitem", { name: "刪除" }).click();
  // it leaves the article (to /read, which opens another one)
  await page.waitForURL((u) => !u.pathname.endsWith(A));
  await gone(page.getByRole("navigation", { name: "目錄" }).getByText("原子習慣"));
  equal((await searchHits(h, "獨特字眼")).includes(A), false, "search has it no more");
  await openTrash(page, h);
  await visible(row(page, "原子習慣").locator(".trash-left", { hasText: "還剩 30 天" }));
  await visible(row(page, "原子習慣").getByText("文章 · 讀書筆記"));
  await visible(page.getByText(/垃圾桶約 \d+ B。/));

  // 2. 還原: back in its folder, with its words found and what mentions it; the toast's 打開 opens it
  await row(page, "原子習慣").getByRole("button", { name: "還原「原子習慣」" }).click();
  const toast = page.locator(".toast", { hasText: "已還原「原子習慣」" });
  await visible(toast);
  await gone(row(page, "原子習慣"));
  await visible(page.getByText("垃圾桶是空的"));
  await toast.getByRole("button", { name: "打開" }).click();
  await page.waitForURL(`${h.baseUrl}/read/${A}`);
  await visible(page.getByRole("heading", { name: "原子習慣", level: 1 }));
  await visible(page.locator(".article-meta").getByText("被 1 個地方提到"));
  equal((await (await h.api(`/api/articles/${A}`)).json()).folderId, notes, "back in its folder");
  equal((await searchHits(h, "獨特字眼")).includes(A), true, "found again");

  // 3. a folder deleted with what is in it (2026-12-22): the confirm counts the articles, its subfolders' too; 取消 and Esc
  // keep it all; deleted, its articles are in the trash at their old place, and one restored brings its folders back
  const passing = await folder(h, "暫時");
  const deeper = (await (await h.api("/api/folders", json({ name: "更深", parentId: passing }))).json()).id as string;
  const C = await article(h, "暫時的筆記", "x", passing);
  const D = await article(h, "更深的筆記", "y", deeper);
  const empty = await folder(h, "空的資料夾");
  await page.goto(`${h.baseUrl}/read/${C}`);
  const tree = page.getByRole("navigation", { name: "目錄" });
  const askDelete = async (name: string) => {
    await tree.locator(".tree-row.tree-folder", { hasText: name }).first().hover();
    await tree.getByRole("button", { name: `${name} 的選單`, exact: true }).click();
    await tree.getByRole("menuitem", { name: "刪除" }).click();
    return page.getByRole("dialog", { name: `刪除資料夾「${name}」？` });
  };
  let asking = await askDelete("暫時");
  await visible(asking.getByText("裡面的 2 篇文章（含 1 個子資料夾裡的）會一起移到垃圾桶", { exact: false }));
  equal(await asking.getByRole("button", { name: "取消" }).evaluate((el) => el === document.activeElement), true, "取消 has the focus");
  if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/trash-delete-folder.png` }); }
  await asking.getByRole("button", { name: "取消" }).click();
  await gone(asking);
  asking = await askDelete("暫時");
  await page.keyboard.press("Escape");
  await gone(asking);
  equal((await (await h.api("/api/folders")).json()).some((f: { id: string }) => f.id === passing), true, "取消 and Esc delete nothing");
  asking = await askDelete("暫時");
  await asking.getByRole("button", { name: "刪除資料夾與 2 篇文章" }).click();
  // the article open went with it
  await page.waitForURL((u) => !u.pathname.endsWith(C));
  await gone(tree.locator(".tree-row.tree-folder", { hasText: "暫時" }));
  const folderIds = async () => ((await (await h.api("/api/folders")).json()) as { id: string }[]).map((f) => f.id);
  equal((await folderIds()).some((id) => id === passing || id === deeper), false, "the folder and its subfolder are gone");
  // an empty one asks with no more words
  asking = await askDelete("空的資料夾");
  await gone(asking.locator("p"));
  await asking.getByRole("button", { name: "刪除", exact: true }).click();
  await gone(tree.locator(".tree-row.tree-folder", { hasText: "空的資料夾" }));
  equal((await folderIds()).includes(empty), false, "the empty folder is gone");
  await openTrash(page, h);
  await visible(row(page, "暫時的筆記").getByText("文章 · 暫時", { exact: false }));
  await visible(row(page, "更深的筆記").getByText("文章 · 暫時 / 更深", { exact: false }));
  await row(page, "更深的筆記").getByRole("button", { name: "還原「更深的筆記」" }).click();
  await gone(row(page, "更深的筆記"));
  equal((await (await h.api(`/api/articles/${D}`)).json()).folderId, deeper, "restored into its folder");
  const back = await folderIds();
  equal([back.includes(passing), back.includes(deeper)], [true, true], "its folder and the one above it came back");
  await row(page, "暫時的筆記").getByRole("button", { name: "還原「暫時的筆記」" }).click();
  await gone(row(page, "暫時的筆記"));
  equal((await (await h.api(`/api/articles/${C}`)).json()).folderId, passing, "the other one goes back into the same folder");
  equal((await folderIds()).filter((id) => id === passing).length, 1, "not a second folder");

  // 4. a board comes back with what went with it, not what was deleted on it before; opened while in the trash it says so
  const S = await createSpace(h, "白板一號");
  await putElements(h, S, [card("sticky", "留下來的卡", { x: 0, y: 0 }), card("sticky", "早就刪掉的卡", { x: 300, y: 0 })]);
  const early = ((await (await h.api(`/api/spaces/${S}/elements`)).json()).elements as { id: string; text: string }[])
    .find((e) => e.text === "早就刪掉的卡")!.id;
  await h.api(`/api/spaces/${S}/elements`, { method: "PUT", body: JSON.stringify({ upserts: [], deletes: [early] }) });
  await del(h, `/api/spaces/${S}`);
  await page.goto(`${h.baseUrl}/s/${S}`);
  const boardNotice = page.locator(".trashed-notice");
  await visible(boardNotice.getByText("這個白板在垃圾桶裡，還剩 30 天就會永久刪除。"));
  await boardNotice.getByRole("button", { name: "還原" }).click();
  await visible(page.locator(".card", { hasText: "留下來的卡" }));
  equal(await page.locator(".card", { hasText: "早就刪掉的卡" }).count(), 0, "what was deleted before stays deleted");

  // 5. a mind map is restored too
  const M = (await (await h.api("/api/spaces", json({ name: "心智圖一號", kind: "mindmap" }))).json()).id as string;
  await del(h, `/api/spaces/${M}`);
  await openTrash(page, h);
  await visible(row(page, "心智圖一號").getByText("心智圖", { exact: false }));
  await page.getByRole("tab", { name: "文章" }).click();
  await gone(row(page, "心智圖一號"));
  await visible(page.getByText("沒有這一類刪掉的東西。"));
  await page.getByRole("tab", { name: "白板" }).click();
  await row(page, "心智圖一號").getByRole("button", { name: "還原「心智圖一號」" }).click();
  await page.locator(".toast").getByRole("button", { name: "打開" }).click();
  await visible(page.locator(".mind-node.centre", { hasText: "心智圖一號" }));

  // 6. 永久刪除 asks first; then it is gone, what mentions it says so, the image only it showed is gone and the shared one stays
  const mine = await uploadImage(h, await png("#c84"), "image/png");
  const shared = await uploadImage(h, await png("#48c"), "image/png");
  const P = await article(h, "要永久刪除的", `![](/api/files/${mine}/display) ![](/api/files/${shared}/display) 永久刪除的字眼`);
  await article(h, "還在用圖的", `![](/api/files/${shared}/display)`);
  const R = await article(h, "提到要刪的", `見 [[${P}|要永久刪除的]]`);
  await del(h, `/api/articles/${P}`);
  await openTrash(page, h);
  await row(page, "要永久刪除的").getByRole("button", { name: "「要永久刪除的」的更多動作" }).click();
  await page.getByRole("menuitem", { name: "永久刪除…" }).click();
  const confirm = page.getByRole("dialog", { name: "永久刪除「要永久刪除的」？" });
  await visible(confirm.getByText("刪掉之後就救不回來了", { exact: false }));
  equal(await confirm.getByRole("button", { name: "取消" }).evaluate((el) => el === document.activeElement), true, "取消 has the focus");
  await confirm.getByRole("button", { name: "永久刪除" }).click();
  await gone(row(page, "要永久刪除的"));
  await visible(page.locator(".toast", { hasText: "已永久刪除「要永久刪除的」" }));
  equal((await h.api(`/api/articles/${P}`)).status, 404, "gone");
  equal((await h.api(`/api/trash/${P}/restore`, { method: "POST" })).status, 404, "nothing to restore");
  equal((await searchHits(h, "永久刪除的字眼")).includes(P), false, "not found");
  await eventually(async () => (await h.api(`/api/files/${mine}/display`)).status, 404, "the image only it showed");
  equal((await h.api(`/api/files/${shared}/display`)).status, 200, "the image another article shows");
  await page.goto(`${h.baseUrl}/read/${R}`);
  await visible(page.locator(".article-body .mention-deleted", { hasText: "已刪除的內容" }));

  // 7. what has been in it for 30 days is removed for good (its time moved back in the database)
  const O = await article(h, "放太久的", "x");
  await del(h, `/api/articles/${O}`);
  const db = new Database(join(h.dataDir, "e2e.db"));
  db.prepare("UPDATE articles SET deleted_at = ? WHERE id = ?").run(Date.now() - 30 * DAY - 60_000, O);
  db.close();
  await openTrash(page, h);
  await visible(page.getByText("垃圾桶是空的"));
  equal((await (await h.api(`/api/articles/${O}`)).json()).trash, undefined, "no longer in the trash");

  // 8. an article in the trash, opened, says so with 還原; 同步與備份 says how much the trash holds
  const N = await article(h, "打開看看的", "內容還在");
  await del(h, `/api/articles/${N}`);
  await page.goto(`${h.baseUrl}/settings/backup`);
  const line = page.getByRole("group", { name: "垃圾桶" });
  await visible(line.getByText(/垃圾桶約 \d+ B，30 天內會永久刪除。/));
  await line.getByRole("link", { name: "打開垃圾桶" }).click();
  await page.waitForURL(`${h.baseUrl}/settings/trash`);
  await visible(row(page, "打開看看的"));
  await page.goto(`${h.baseUrl}/read/${N}`);
  const notice = page.locator(".trashed-notice");
  await visible(notice.getByText("這篇文章在垃圾桶裡，還剩 30 天就會永久刪除。"));
  await notice.getByRole("button", { name: "還原" }).click();
  await visible(page.getByRole("heading", { name: "打開看看的", level: 1 }));

  // 清空垃圾桶 asks first, and empties it
  const E1 = await article(h, "清空一", "x");
  const E2 = await createSpace(h, "清空二");
  await del(h, `/api/articles/${E1}`);
  await del(h, `/api/spaces/${E2}`);
  await openTrash(page, h);
  await page.getByRole("button", { name: "清空垃圾桶" }).click();
  const emptying = page.getByRole("dialog", { name: "清空垃圾桶？" });
  await visible(emptying.getByText("裡面的 2 個文章、白板與圖片都會永久刪除", { exact: false }));
  await emptying.getByRole("button", { name: "清空垃圾桶" }).click();
  await visible(page.getByText("垃圾桶是空的"));
  equal((await (await h.api("/api/trash")).json()).items, [], "emptied");

  // 9. the trash at a phone's width: the days left go into the gray words, nothing scrolls sideways
  const F = await article(h, "手機上刪的", "x");
  await del(h, `/api/articles/${F}`);
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await openTrash(phone, h);
  await visible(row(phone, "手機上刪的").locator(".trash-meta").getByText("還剩 30 天", { exact: false }));
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll");
  const restoreButton = row(phone, "手機上刪的").getByRole("button", { name: "還原「手機上刪的」" });
  equal(((await restoreButton.boundingBox())?.height ?? 0) >= 40, true, "a finger can press 還原");
  await restoreButton.click();
  await gone(row(phone, "手機上刪的"));
  await phone.close();

  // 10. privacy: a visitor gets the same 401 from all of it; a read-only token can look but not restore or delete
  const G = await article(h, "秘密的", "x");
  await del(h, `/api/articles/${G}`);
  const visitor = await h.newPage();
  const bodies = new Set<string>();
  for (const [method, path] of [["GET", "/api/trash"], ["GET", "/api/trash/size"], ["POST", `/api/trash/${G}/restore`],
    ["POST", "/api/trash/nope/restore"], ["DELETE", `/api/trash/${G}`], ["DELETE", "/api/trash"], ["GET", `/api/articles/${G}`]] as const) {
    const res = await visitor.request.fetch(`${h.baseUrl}${path}`, { method });
    equal(res.status(), 401, `a visitor's ${method} ${path}`);
    bodies.add(await res.text());
  }
  equal([...bodies], [JSON.stringify({ error: "unauthorized" })], "one answer for all");
  await visitor.close();
  const token = (await (await h.api("/api/tokens", json({ name: "部落格", readOnly: true }))).json()).token as string;
  const asToken = (method: string, path: string) => fetch(`${h.apiUrl}${path}`, { method, headers: { authorization: `Bearer ${token}` } });
  equal((await asToken("GET", "/api/trash")).status, 200, "a read-only token reads the trash");
  const kept = await folder(h, "留著的資料夾");
  for (const [method, path] of [["POST", `/api/trash/${G}/restore`], ["DELETE", `/api/trash/${G}`], ["DELETE", "/api/trash"],
    ["DELETE", `/api/folders/${kept}?withContents=1`]] as const) {
    const res = await asToken(method, path);
    equal(res.status, 403, `a read-only token's ${method} ${path}`);
    equal((await res.json()).error, "read_only_token", "why");
  }
  equal((await (await h.api("/api/trash")).json()).items.map((i: { id: string }) => i.id), [G], "still in the trash");
  equal(B.length > 0, true, "the mentioning article is there");
}
