import type { Page } from "playwright-core";
import { equal, eventually, visible } from "../assert";
import { buildBoardCard } from "@think/shared";
import { card, createSpace, randomIndex, putElements } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** A card becomes its page and the page goes back into it (docs/adr/0116-into-and-back.md), on a wide screen and a phone. */
export async function run(h: Harness) {
  const post = async (path: string, body: unknown) => (await (await h.api(path, { method: "POST", body: JSON.stringify(body) })).json()) as { id: string };
  const text = "習慣是複利，每天進步一點點，一年之後就是很大的差別。\n\n".repeat(12);
  for (let i = 1; i <= 12; i++) await post("/api/inbox/articles", { title: `頭條 ${i}`, body: text, source: "早報" });
  await post("/api/listed-books", { title: "快思慢想" });
  const inner = await createSpace(h, "讀書會");
  await putElements(h, inner, [card("sticky", "便利貼一", { x: 200, y: 200 }), card("sticky", "遠處", { x: 4200, y: 2400 })]);
  const outer = await createSpace(h, "總覽");
  await putElements(h, outer, [buildBoardCard({ spaceId: inner, x: 200, y: 200, index: randomIndex() })]);

  for (const device of ["desktop", "phone"] as const) {
    const page = await h.newPage({ loggedIn: true, motion: true, ...(device === "phone" ? { device } : {}) });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await watch(page);
    const settled = () => eventually(() => page.evaluate(() => document.documentElement.dataset.motion ?? "still"), "still", `${device}: the motion ends`);
    /** what has just been seen; nothing of it is left on the page */
    const grew = async (what: string, want: string, part = true) => {
      await settled();
      const got = await page.evaluate(() => (window as any).__take()) as { grow: string[]; parts: number; blank: number };
      equal([got.grow, got.parts > 0, got.blank], [[want], part, 0], `${device}: ${what}`);
      const left = await page.evaluate(() => [document.documentElement.dataset.grow ?? "", document.documentElement.style.getPropertyValue("--grow-from"),
        [...document.querySelectorAll<HTMLElement>("*")].filter((e) => (e.style as any).viewTransitionName).length]);
      equal(left, ["", "", 0], `${device}: ${what}, nothing left of it`);
    };

    // 1. an article of the inbox, from the middle of the list
    await page.goto(`${h.baseUrl}/inbox`);
    const item = page.locator(".inbox-item").nth(7);
    await visible(item);
    await item.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const was = await item.evaluate((el) => el.getBoundingClientRect().top);
    if (SHOTS) await slow(page, 0.05);
    await item.locator(".inbox-title").click();
    if (SHOTS) await shot(page, `grow-article-${device}`);
    await visible(page.locator(".article-read"));
    await grew("into an article", "into");
    if (SHOTS) await slow(page, 0.05);
    await page.getByRole("link", { name: "回到收件匣" }).click();
    if (SHOTS) await shot(page, `grow-article-back-${device}`);
    await visible(item);
    await grew("out of it", "back");
    equal(Math.abs(await item.evaluate((el) => el.getBoundingClientRect().top) - was) <= 1, true, `${device}: the same card, where it was`);
    // the browser's own back and forward
    await page.goBack();
    await visible(page.locator(".article-read"));
    await settled();
    await page.evaluate(() => (window as any).__take());
    await page.goForward();
    await visible(item);
    await grew("the browser's forward to the list", "back");

    // 2. its card is not in the list gone to: the page goes, without growing
    await item.locator(".inbox-title").click();
    await visible(page.locator(".article-read"));
    await grew("into it again", "into");
    await page.getByRole("button", { name: "略過" }).filter({ visible: true }).first().click();
    await visible(page.locator(".inbox-item").first());
    await settled();
    equal(await page.evaluate(() => (window as any).__take().grow), [], `${device}: no card to go back into`);

    // 3. a board: shown once it is all in sight, and back into its tile
    await page.goto(`${h.baseUrl}/spaces`);
    const tile = page.locator(".board-link", { hasText: "讀書會" });
    await visible(tile);
    if (SHOTS) await slow(page, 0.05);
    await tile.click();
    if (SHOTS) await shot(page, `grow-board-${device}`);
    await visible(page.locator(".excalidraw canvas").first());
    await grew("into a board", "into");
    await eventually(() => page.locator(".canvas-page.fitting").count(), 0, `${device}: the board is shown`);
    await page.locator(".canvas-title .back").or(page.locator('.app-ribbon [data-area="spaces"]')).filter({ visible: true }).first().click();
    await visible(tile);
    await grew("out of a board", "back");

    // 4. a board's card on another board
    await page.locator(".board-link", { hasText: "總覽" }).click();
    await visible(page.locator(".board-open"));
    await settled();
    await page.evaluate(() => (window as any).__take());
    await page.locator(".board-open").click();
    await eventually(async () => new URL(page.url()).pathname, `/s/${inner}`, `${device}: the card's board`);
    await grew("into a board from its card", "into");

    // 5. a book's cover
    await page.goto(`${h.baseUrl}/books`);
    const cover = page.locator(".listed-row .book-cover");
    await visible(cover);
    await cover.click();
    await visible(page.locator(".listed-book"));
    await grew("into a book", "into");
    await page.locator(".listed-book-back").click();
    await visible(cover);
    await grew("out of a book", "back");
    equal(errors, [], `${device}: no errors`);
    await page.context().close();
  }
}

/** every frame: which way it grew, whether a part went along, and whether the page has words */
const watch = (page: Page) => page.addInitScript({ content: `
  const fresh = () => ({ grow: [], parts: 0, blank: 0 });
  window.__seen = fresh();
  window.__take = () => { const s = window.__seen; window.__seen = fresh(); last = undefined; return s; };
  let last;
  const look = () => {
    const s = window.__seen, grow = document.documentElement?.dataset.grow;
    if (grow && grow !== last) s.grow.push(grow);
    last = grow;
    for (const a of document.getAnimations?.() ?? []) if ((a.effect?.pseudoElement ?? "").includes("(grown-part)")) s.parts++;
    if (grow && !document.querySelector(".inbox-item, .article-read, .board-link, .canvas-page, .books-page, .listed-book")) s.blank++;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);` });
async function slow(page: Page, rate: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: rate });
}
/** half way, then on at its own pace */
async function shot(page: Page, name: string) {
  await page.waitForFunction(() => document.documentElement.dataset.grow && document.getAnimations().length);
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  await slow(page, 1);
  await page.evaluate(() => { for (const a of document.getAnimations()) a.playbackRate = 1; });
}
