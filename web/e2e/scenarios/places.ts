import type { Page } from "playwright-core";
import { equal, eventually, visible } from "../assert";
import { card, createSpace, getElements, putElements } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** Going back is to where it was (docs/adr/0114-back-to-where-it-was.md): the scrolling of each page, and the view of each board. */
export async function run(h: Harness) {
  const post = async (path: string, body: unknown) => (await (await h.api(path, { method: "POST", body: JSON.stringify(body) })).json()) as { id: string };
  const text = "習慣是複利，每天進步一點點，一年之後就是很大的差別。".repeat(12);
  const long = Array.from({ length: 30 }, () => text).join("\n\n");
  for (let i = 1; i <= 24; i++) await post("/api/inbox/articles", { title: `第 ${i} 則`, body: long, source: "早報" });
  const docs = [await post("/api/articles", { title: "長的筆記", body: long }), await post("/api/articles", { title: "另一篇", body: long })];
  for (let i = 1; i <= 40; i++) await post("/api/listed-books", { title: `書 ${i}`, category: "思維模型" });
  const boards: string[] = [];
  for (let i = 1; i <= 32; i++) boards.push(await createSpace(h, `白板 ${i}`));
  await putElements(h, boards[0]!, [card("sticky", "左上", { x: 0, y: 0 }), card("sticky", "右下", { x: 1600, y: 1200 })]);
  const wall = await createSpace(h, "很多卡片");
  await putElements(h, wall, Array.from({ length: 150 }, (_, i) => card("sticky", `卡片 ${i}`, { x: (i % 15) * 300, y: Math.floor(i / 15) * 300 })));
  const map = await post("/api/spaces", { name: "心智圖的白板", kind: "mindmap" });
  const centre = (await getElements(h, map.id))[0]!;
  await putElements(h, map.id, Array.from({ length: 30 }, (_, i) => ({
    id: `seedkid${String(i).padStart(4, "0")}`, kind: "node" as const, text: `節點 ${i}`, data: { type: "mind" as const, parent: centre.id, order: `a${String.fromCharCode(97 + i % 26)}${i < 26 ? 1 : 2}` },
  })) as any);

  for (const device of ["desktop", "phone"] as const) {
    const page = await h.newPage({ loggedIn: true, device });
    const top = () => page.evaluate(() => Math.round(document.scrollingElement!.scrollTop));
    const scrollTo = async (y: number) => {
      await page.evaluate((to) => window.scrollTo(0, to), y);
      await eventually(top, y, "scrolled");
    };
    const said = (what: string) => `${device}: ${what}`;

    // 收件匣 → an article → ‹ 收件匣, and the browser's back
    await page.goto(`${h.baseUrl}/inbox`);
    const item = page.locator(".inbox-item", { hasText: "第 12 則" });
    await visible(item);
    const title = item.locator(".inbox-title");
    await title.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(200);
    const listAt = await top();
    const at = (await title.boundingBox())!.y;
    const openIt = async () => { await title.click(); await visible(page.locator(".article-read")); };
    await openIt();
    equal(await page.locator(".reader-main").evaluate((el) => el.scrollTop), 0, said("the article starts at its top"));
    await page.getByRole("link", { name: "回到收件匣" }).click();
    await visible(item);
    equal([await top(), (await title.boundingBox())!.y], [listAt, at], said("‹ 收件匣: where it was"));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/places-inbox-${device}.png` });
    await openIt();
    await page.locator(".reader-main").evaluate((el) => { el.scrollTop = 500; });
    await page.goBack();
    await visible(item);
    await eventually(top, listAt, said("the browser's back: where it was"));
    await page.goForward();
    await visible(page.locator(".article-read"));
    await eventually(() => page.locator(".reader-main").evaluate((el) => Math.round(el.scrollTop)), 500, said("forward: where the article was read to"));
    await page.goBack();
    await visible(item);
    await eventually(top, listAt, said("back again"));

    // (a wide screen has no ← on a board: the ribbon's 白板 is the way back)
    const up = device === "desktop" ? page.locator('.app-ribbon [data-area="spaces"]') : page.getByRole("button", { name: "所有白板" });

    // 白板 → a board → ←; the board opened again is as it was left
    const list = async () => { await page.goto(`${h.baseUrl}/spaces`); await visible(page.locator(".board-link")); };
    await list();
    const link = page.locator(".board-link", { hasText: /^白板 1$/ });
    await link.scrollIntoViewIfNeeded();
    const shelf = await top();
    equal(shelf > 0, true, said("the shelf is long enough to scroll"));
    await link.click();
    const near = page.locator(".card.sticky", { hasText: "左上" });
    await visible(near);
    // settled: a board first opened fits itself to the screen
    const box = async () => { const b = (await near.boundingBox())!; return [b.x, b.y, b.width].map(Math.round); };
    await still(page, box);
    if (device === "desktop") {
      await page.mouse.move(700, 450);
      await page.mouse.wheel(120, 90);
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, -100);
      await page.keyboard.up("Control");
    }
    const left = await still(page, box);
    await up.click();
    await visible(page.locator(".board-link"));
    await eventually(top, shelf, said("← on a board: the shelf where it was"));
    await link.click();
    await visible(near);
    equal(close(await still(page, box), left), true, said(`the board as it was left ${left}, not ${await box()}`));
    // a place on it asked for goes first
    await page.goBack();
    await visible(page.locator(".board-link"));

    // a mind map
    const mapLink = page.locator(".board-link", { hasText: "心智圖的白板" });
    await mapLink.click();
    const node = page.locator(".mind-node", { hasText: /^節點 5$/ });
    await visible(node);
    await page.locator(".mind-viewport").evaluate((el) => { el.scrollTop += 140; el.scrollLeft += 60; });
    const nodeBox = async () => { const b = (await node.boundingBox())!; return [b.x, b.y, b.width].map(Math.round); };
    const mapLeft = await still(page, nodeBox);
    await up.click();
    await visible(page.locator(".board-link"));
    await mapLink.click();
    await visible(node);
    equal(close(await still(page, nodeBox), mapLeft), true, said(`the mind map as it was left ${mapLeft}, not ${await nodeBox()}`));

    // 書庫, with its category in the address
    await page.goto(`${h.baseUrl}/books?category=${encodeURIComponent("思維模型")}`);
    const book = page.locator(".book-cover").nth(25);
    await visible(book);
    await book.scrollIntoViewIfNeeded();
    const shelfAt = [await top(), new URL(page.url()).search] as const;
    equal(shelfAt[0] > 0, true, said("the books are enough to scroll"));
    await book.click();
    await page.locator(".listed-book-back").click();
    await visible(book);
    await eventually(async () => [await top(), new URL(page.url()).search] as const, shelfAt, said("the shelf where it was, in its category"));

    // 卡片: three pages of the wall down
    await page.goto(`${h.baseUrl}/cards`);
    await visible(page.locator(".wall-card"));
    await eventually(async () => { await page.evaluate(() => window.scrollTo(0, 1e6)); return await page.locator(".wall-card").count() >= 150; }, true, said("the whole wall"));
    await scrollTo(2000);
    await page.goto(`${h.baseUrl}/cards`);
    await visible(page.locator(".wall-card"));
    await eventually(async () => { await page.evaluate(() => window.scrollTo(0, 1e6)); return await page.locator(".wall-card").count() >= 150; }, true, said("the whole wall again"));
    await scrollTo(2000);
    const area = device === "desktop" ? page.locator('.app-ribbon [data-area="spaces"]') : page.locator(".app-tabs a, .tab-bar a, .tab-item").filter({ hasText: "白板" });
    await area.first().click();
    await visible(page.locator(".board-link"));
    equal(await top(), 0, said("another area starts at its top"));
    await page.goBack();
    await visible(page.locator(".wall-card"));
    await eventually(top, 2000, said("the wall where it was"));

    // 文件: back to the article read before, and a reload, where they were read to
    if (device === "desktop") {
      const main = () => page.locator(".reader-main").evaluate((el) => Math.round(el.scrollTop));
      await page.goto(`${h.baseUrl}/read/${docs[0]!.id}`);
      await visible(page.getByRole("heading", { level: 1, name: "長的筆記" }));
      await page.locator(".reader-main").evaluate((el) => { el.scrollTop = 800; });
      await page.locator(".reader-tree").getByText("另一篇").click();
      await visible(page.getByRole("heading", { level: 1, name: "另一篇" }));
      equal(await main(), 0, "the next article starts at its top");
      await page.goBack();
      await visible(page.getByRole("heading", { level: 1, name: "長的筆記" }));
      await eventually(main, 800, "the article before, where it was read to");
      await page.reload();
      await visible(page.getByRole("heading", { level: 1, name: "長的筆記" }));
      await eventually(main, 800, "reloaded, where it was read to");
    }
    await page.context().close();
  }
}

/** what `read` gives once it stops changing */
async function still<T>(page: Page, read: () => Promise<T>): Promise<T> {
  let last = JSON.stringify(await read());
  for (let same = 0, i = 0; same < 4 && i < 60; i++) {
    await page.waitForTimeout(100);
    const now = JSON.stringify(await read());
    same = now === last ? same + 1 : 0;
    last = now;
  }
  return JSON.parse(last) as T;
}
const close = (a: number[], b: number[]) => a.every((n, i) => Math.abs(n - b[i]!) <= 2);
