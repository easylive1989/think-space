import Database from "better-sqlite3";
import { join } from "node:path";
import sharp from "sharp";
import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { uploadImage } from "../fixtures";

/**
 * 沒用到的圖片與影片 (docs/superpowers/specs/2026-12-19-unused-images-design.md): an image nothing uses (an old version of
 * an article still counts) waits in the trash's 圖片 for 30 days, and is removed for good then, or when asked; an
 * image only old versions show is deleted from 版本歷史. The daily check is the server's (its unit tests): here the
 * database says what it found, as the trash's own scenario moves times back.
 */
const DAY = 24 * 3600_000;
const SHOTS = process.env.E2E_SHOTS;
const json = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });
const png = (color: string, width = 160, height = 100) =>
  sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
const pic = (id: string) => `![](/api/files/${id}/display)`;

async function article(h: Harness, title: string, body: string): Promise<string> {
  const res = await h.api("/api/articles", json({ title, body }));
  if (!res.ok) throw new Error(`article: ${res.status} ${await res.text()}`);
  return (await res.json()).id;
}

/** what the daily check writes: these were found unused `ago` ms ago */
function found(h: Harness, ids: string[], ago = 0) {
  const db = new Database(join(h.dataDir, "e2e.db"));
  const mark = db.prepare("INSERT INTO file_unused (kind, id, since) VALUES ('image', ?, ?) ON CONFLICT (kind, id) DO UPDATE SET since = excluded.since");
  for (const id of ids) mark.run(id, Date.now() - ago);
  db.close();
}

const row = (page: Page, id: string) => page.locator(`.trash-row[data-id="${id}"]`);
async function openImages(page: Page, h: Harness) {
  await page.goto(`${h.baseUrl}/settings/trash`);
  await visible(page.getByRole("heading", { name: "垃圾桶", level: 2 }));
  await page.getByRole("tab", { name: "圖片" }).click();
}

export async function run(h: Harness) {
  const page = await h.newPage({ loggedIn: true });

  // 1. an image nothing uses is in 圖片 with its picture, 沒有地方用到 and 還剩 30 天, and no 還原; 全部 has it too
  const A = await uploadImage(h, await png("#3b6fd8"), "image/png");
  const old = await uploadImage(h, await png("#e08a1e", 120, 90), "image/png");
  const kept = await article(h, "留著的", "x");
  found(h, [A]);
  found(h, [old], 27 * DAY);
  await openImages(page, h);
  await visible(row(page, A).getByText("圖片 · 160×100"));
  await visible(row(page, A).getByText("沒有地方用到", { exact: false }));
  await visible(row(page, A).locator(".trash-left", { hasText: "還剩 30 天" }));
  await visible(row(page, old).locator(".trash-left.warn", { hasText: "還剩 3 天" }));
  await eventually(() => row(page, A).locator("img.trash-thumb").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), true, "its picture");
  equal(await row(page, A).getByRole("button", { name: /還原/ }).count(), 0, "no 還原 for an image");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/unused-trash-desktop.png` });
  await page.getByRole("tab", { name: "全部" }).click();
  await visible(row(page, A));
  await page.getByRole("tab", { name: "文章" }).click();
  await gone(row(page, A));
  equal(kept.length > 0, true, "an article is there");

  // 2. 永久刪除… asks first (取消 has the focus), then the image is gone, from the list and the server
  await openImages(page, h);
  await row(page, A).getByRole("button", { name: "「圖片 · 160×100」的更多動作" }).click();
  await page.getByRole("menuitem", { name: "永久刪除…" }).click();
  const asking = page.getByRole("dialog", { name: "永久刪除這張圖片？" });
  await visible(asking.getByText("刪掉之後就救不回來了。"));
  equal(await asking.getByRole("button", { name: "取消" }).evaluate((b) => b === document.activeElement), true, "取消 has the focus");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/unused-trash-confirm.png` });
  await asking.getByRole("button", { name: "永久刪除" }).click();
  await visible(page.locator(".toast", { hasText: "已永久刪除「圖片 · 160×100」" }));
  await gone(row(page, A));
  await eventually(async () => (await h.api(`/api/files/${A}/display`)).status, 404, "removed for good");

  // 3. marked 30 days ago: gone for good before it is listed again
  found(h, [old], 30 * DAY + 60_000);
  await page.goto(`${h.baseUrl}/settings/trash`);
  await visible(page.getByText("垃圾桶是空的"));
  await eventually(async () => (await h.api(`/api/files/${old}/display`)).status, 404, "removed after its 30 days");

  // 4. used again since it was found: 永久刪除 does not remove it, and the list lets go of it
  const back = await uploadImage(h, await png("#22c55e"), "image/png");
  found(h, [back]);
  await openImages(page, h);
  await visible(row(page, back));
  await article(h, "放回去的", pic(back));
  await row(page, back).getByRole("button", { name: /更多動作/ }).click();
  await page.getByRole("menuitem", { name: "永久刪除…" }).click();
  await page.getByRole("dialog", { name: "永久刪除這張圖片？" }).getByRole("button", { name: "永久刪除" }).click();
  await visible(page.locator(".toast", { hasText: "沒有做成" }));
  equal((await h.api(`/api/files/${back}/display`)).status, 200, "still there: an article shows it");

  // 5. 清空垃圾桶 removes the images in it too
  const E = await uploadImage(h, await png("#a855f7"), "image/png");
  const gone1 = await article(h, "清空的", "x");
  await h.api(`/api/articles/${gone1}`, { method: "DELETE" });
  const db = new Database(join(h.dataDir, "e2e.db"));
  db.prepare("DELETE FROM file_unused").run();
  db.close();
  found(h, [E]);
  await page.goto(`${h.baseUrl}/settings/trash`);
  await page.getByRole("button", { name: "清空垃圾桶" }).click();
  const emptying = page.getByRole("dialog", { name: "清空垃圾桶？" });
  await visible(emptying.getByText("裡面的 2 個文章、白板與圖片都會永久刪除", { exact: false }));
  await emptying.getByRole("button", { name: "清空垃圾桶" }).click();
  await visible(page.getByText("垃圾桶是空的"));
  await eventually(async () => (await h.api(`/api/files/${E}/display`)).status, 404, "the image went with it");

  // 6. at a phone's width: the picture, the gray words with the days left, and ⋯ to delete it
  const P = await uploadImage(h, await png("#ef4444"), "image/png");
  found(h, [P]);
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await openImages(phone, h);
  await visible(row(phone, P).locator(".trash-meta").getByText("還剩 30 天", { exact: false }));
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/unused-trash-phone.png` });
  await row(phone, P).getByRole("button", { name: /更多動作/ }).click();
  await phone.getByRole("menuitem", { name: "永久刪除…" }).click();
  await phone.getByRole("dialog", { name: "永久刪除這張圖片？" }).getByRole("button", { name: "永久刪除" }).click();
  await gone(row(phone, P));
  await phone.close();

  // 8. 版本歷史: an image only the old version shows is deleted from there (asked first), and drawn 「圖片已刪除」 after;
  // the one the article shows now is still used, so it is only told so; restored, the version's words come back
  // without the picture
  const was = await uploadImage(h, await png("#0ea5e9", 200, 120), "image/png");
  const now = await uploadImage(h, await png("#f59e0b", 200, 120), "image/png");
  const doc = await article(h, "開發紀錄", `架構圖：\n\n${pic(was)}\n\n說明`);
  const base = (await (await h.api(`/api/articles/${doc}`)).json()).version;
  equal((await h.api(`/api/articles/${doc}`, { method: "PATCH", body: JSON.stringify({ base, body: `架構圖：\n\n${pic(now)}\n\n說明` }) })).status, 200, "replaced");
  await page.goto(`${h.baseUrl}/read/${doc}`);
  await page.locator(".article-top").getByRole("button", { name: "更多動作" }).click();
  await page.getByRole("menuitem", { name: "版本歷史…" }).click();
  await page.waitForURL(`${h.baseUrl}/read/${doc}?history`);
  const main = page.locator(".history-main");
  await main.getByRole("tab", { name: "只看這一版" }).click();
  const oldPic = main.locator(`img[src="/api/files/${was}/display"]`);
  await oldPic.hover();
  await main.getByRole("button", { name: "這張圖片的更多動作" }).click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/unused-history-menu.png` });
  await page.getByRole("menuitem", { name: "永久刪除這張圖片…" }).click();
  const removing = page.getByRole("dialog", { name: "永久刪除這張圖片？" });
  await visible(removing.getByText("舊版本裡，這張圖都會顯示「圖片已刪除」", { exact: false }));
  equal(await removing.getByRole("button", { name: "取消" }).evaluate((b) => b === document.activeElement), true, "取消 has the focus");
  await removing.getByRole("button", { name: "永久刪除" }).click();
  await visible(main.locator(".media-gone", { hasText: "圖片已刪除" }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/unused-history-gone.png` });
  await eventually(async () => (await h.api(`/api/files/${was}/display`)).status, 404, "removed for good");
  equal((await h.api(`/api/files/${now}/display`)).status, 200, "the one the article shows now stays");
  // opened again: the deleted one is said so, not broken
  await page.reload();
  await main.getByRole("tab", { name: "只看這一版" }).click();
  await visible(main.locator(".media-gone", { hasText: "圖片已刪除" }));
  // the one in use: the dialog only says so
  await main.getByRole("tab", { name: "和目前比較" }).click();
  await main.locator(`img[src="/api/files/${now}/display"]`).first().hover();
  await main.getByRole("button", { name: "這張圖片的更多動作" }).click();
  await page.getByRole("menuitem", { name: "永久刪除這張圖片…" }).click();
  const inUse = page.getByRole("dialog", { name: "永久刪除這張圖片？" });
  await visible(inUse.getByText("還有地方在用這張圖片，先從那裡拿掉才能永久刪除。"));
  equal(await inUse.getByRole("button", { name: "永久刪除" }).count(), 0, "nothing to press but 關閉");
  await inUse.getByRole("button", { name: "關閉" }).click();
  equal((await h.api(`/api/files/${now}/display`)).status, 200, "still there");
  // restored: the words come back, the picture is said to be deleted
  await page.locator(".history-bar").getByRole("button", { name: "還原成這一版" }).click();
  await page.getByRole("dialog", { name: "還原成這一版？" }).getByRole("button", { name: "還原", exact: true }).click();
  await page.waitForURL(`${h.baseUrl}/read/${doc}`);
  await visible(page.locator(".article-read .article-body .media-gone", { hasText: "圖片已刪除" }));

  // 7. privacy: a visitor gets the same 401 for an image in the trash, and a read-only token cannot delete it
  const S = await uploadImage(h, await png("#64748b"), "image/png");
  found(h, [S]);
  const visitor = await h.newPage();
  for (const [method, path] of [["DELETE", `/api/trash/${S}`], ["GET", "/api/trash"], ["GET", `/api/media/${S}`], ["DELETE", `/api/media/${S}`],
    ["DELETE", "/api/media/nope"], ["GET", `/api/files/${S}/display`]] as const) {
    const res = await visitor.request.fetch(`${h.baseUrl}${path}`, { method });
    equal(res.status(), path.startsWith("/api/files") ? 404 : 401, `a visitor's ${method} ${path}`);
  }
  await visitor.close();
  const token = (await (await h.api("/api/tokens", json({ name: "只讀", readOnly: true }))).json()).token as string;
  for (const path of [`/api/trash/${S}`, `/api/media/${S}`]) {
    const res = await fetch(`${h.apiUrl}${path}`, { method: "DELETE", headers: { authorization: `Bearer ${token}` } });
    equal(res.status, 403, `a read-only token cannot delete it (${path})`);
  }
  equal((await h.api(`/api/files/${S}/display`)).status, 200, "still there");
}
