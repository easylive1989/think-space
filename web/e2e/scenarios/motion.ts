import type { Page } from "playwright-core";
import { equal, eventually, visible } from "../assert";
import { card, createSpace, putElements } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** The site's transitions as they move (docs/adr/0115-page-transitions.md); every other scenario asks for less motion. */
export async function run(h: Harness) {
  const post = async (path: string, body: unknown) => (await (await h.api(path, { method: "POST", body: JSON.stringify(body) })).json()) as { id: string };
  const text = "習慣是複利，每天進步一點點，一年之後就是很大的差別。".repeat(12);
  for (const title of ["頭條", "副刊", "社論"]) await post("/api/inbox/articles", { title, body: text, source: "早報" });
  await post("/api/articles", { title: "原子習慣筆記", body: text });
  await post("/api/listed-books", { title: "快思慢想" });
  const board = await createSpace(h, "讀書會");
  await putElements(h, board, [card("sticky", "便利貼一", { x: 200, y: 200 })]);

  const page = await h.newPage({ loggedIn: true, motion: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await watch(page);
  await page.goto(`${h.baseUrl}/inbox`);
  await visible(page.locator(".inbox-item"));
  const area = (a: string) => page.locator(`.app-ribbon [data-area="${a}"]`);
  const settled = () => eventually(() => page.evaluate(() => document.documentElement.dataset.motion ?? "still"), "still", "the motion ends");
  const there = { books: ".books-page h1", spaces: ".board-link", cards: ".wall-card", read: ".reader-tree", inbox: ".inbox-item" } as const;

  // 1. each area comes as a motion, whole: the first time as the second
  for (const round of [1, 2]) for (const a of ["books", "spaces", "cards", "read", "inbox"] as const) {
    await seen(page);
    await area(a).click();
    await visible(page.locator(there[a]));
    await settled();
    const got = await seen(page);
    equal([got.motions, got.blank], [["area"], 0], `${a}, round ${round}: one motion, and no page without words`);
    equal(got.moved.includes("::view-transition-new(root)"), true, `${a}: the page fades in (${got.moved})`);
    equal(got.marks > 0, true, `${a}: the ribbon's mark slides`);
  }

  // 2. 收件匣 has a side column and 書庫 has none: it slides away, and back
  await seen(page);
  await area("books").click();
  await settled();
  equal((await seen(page)).moved.includes("::view-transition-old(side)"), true, "the side column slides out");
  await area("inbox").click();
  await settled();
  equal((await seen(page)).moved.includes("::view-transition-new(side)"), true, "and in again");
  // hidden and shown with the area's own item: the same way
  await area("inbox").click();
  await settled();
  equal((await seen(page)).moved.includes("::view-transition-old(side)"), true, "hidden: it slides out");
  await area("inbox").click();
  await settled();

  // 3. three asked for one after the other: the last one, and nothing left moving
  await page.evaluate(() => { for (const a of ["books", "spaces", "cards"]) document.querySelector<HTMLElement>(`.app-ribbon [data-area="${a}"]`)!.click(); });
  await visible(page.locator(".cards-page"));
  await settled();
  equal([new URL(page.url()).pathname, await page.locator(".cards-page").count()], ["/cards", 1], "the last one asked for");

  // 4. the first press and the first key while it moves do what they do
  await slow(page, 0.05);
  await area("inbox").click();
  await page.waitForFunction(() => document.getAnimations().some((a) => ((a.effect as KeyframeEffect).pseudoElement ?? "").includes("view-transition-new(root)")));
  if (SHOTS) { await page.waitForTimeout(2200); await page.screenshot({ path: `${SHOTS}/motion-area.png` }); }
  await page.getByRole("button", { name: "有全文" }).click();
  equal(await page.getByRole("button", { name: "有全文" }).getAttribute("aria-pressed"), "true", "a press while it moves");
  await eventually(() => page.evaluate(() => document.documentElement.dataset.motion ?? "still"), "still", "and it is over", 2000);
  await area("cards").click();
  await page.waitForFunction(() => document.documentElement.dataset.motion === "area" && document.querySelector(".cards-page"));
  await page.keyboard.press("Control+k");
  await visible(page.locator(".search-dialog"));
  await page.keyboard.press("Escape");
  await slow(page, 1);
  await settled();

  // 5. back and forward move as the links do
  await page.goBack();
  await visible(page.locator(".inbox-item"));
  await settled();
  equal((await seen(page)).motions.at(-1), "area", "the browser's back");
  equal(await page.title(), "收件匣 · Think Space", "the tab says where it is");
  await page.locator(".inbox-title").first().click();
  await visible(page.locator(".article-read"));
  await page.getByRole("link", { name: "回到收件匣" }).click();
  await visible(page.locator(".inbox-item"));
  await settled();
  equal((await seen(page)).motions, ["into", "back"], "into an article, and back");
  equal(await page.title(), "收件匣 · Think Space", "the tab says where it is after an article too");

  // 6. 設定's parts, and the licenses without loading the site again
  await page.evaluate(() => { (window as any).__same = true; });
  await page.locator(".sync-light").first().click();
  await visible(page.locator(".settings-pane"));
  await page.locator('.settings-nav-item[data-part="reading"]').click();
  await settled();
  await page.locator(".settings-foot a").first().click();
  await visible(page.locator(".licenses-page"));
  equal(await page.evaluate(() => (window as any).__same), true, "a page of the site's own, not loaded anew");
  equal(errors, [], "no errors");
  await page.context().close();

  // 7. a phone: the tab bar's mark, and 設定 one deeper
  const phone = await h.newPage({ loggedIn: true, motion: true, device: "phone" });
  await watch(phone);
  await phone.goto(`${h.baseUrl}/inbox`);
  await visible(phone.locator(".inbox-item"));
  await phone.locator(".tab-item").nth(3).click();
  await visible(phone.locator(".board-link"));
  await eventually(async () => (await phone.evaluate(() => document.documentElement.dataset.motion ?? "still")), "still", "settled");
  const tabs = await seen(phone);
  equal([tabs.motions, tabs.marks > 0], [["area"], true], "a phone's tab bar");
  await phone.goto(`${h.baseUrl}/settings`);
  await phone.locator('.settings-nav-item[data-part="reading"]').click();
  await visible(phone.locator(".settings-back"));
  await phone.locator(".settings-back").click();
  await visible(phone.locator(".settings-nav-item").first());
  equal((await seen(phone)).motions, ["into", "back"], "設定, one deeper and back");
  await phone.context().close();

  // 8. asked for less motion, and a browser without view transitions: the pages all the same, at once
  for (const without of ["motion", "support"] as const) {
    const plain = await h.newPage({ loggedIn: true, motion: without === "support" });
    if (without === "support") await plain.addInitScript({ content: "delete Document.prototype.startViewTransition;" });
    await watch(plain);
    await plain.goto(`${h.baseUrl}/inbox`);
    await visible(plain.locator(".inbox-item"));
    for (const a of ["books", "spaces", "inbox"] as const) {
      await plain.locator(`.app-ribbon [data-area="${a}"]`).click();
      await visible(plain.locator(there[a]));
    }
    await plain.goBack();
    await visible(plain.locator(".board-link"));
    const got = await seen(plain);
    equal([got.motions, got.moved], [[], []], `without ${without}: nothing moves`);
    if (without === "motion") equal(got.marks, 0, "nor the mark");
    await plain.context().close();
  }
}

/** every frame: which motion is on, which pictures and marks move, and whether the page has words */
const watch = (page: Page) => page.addInitScript({ content: `
  const fresh = () => ({ motions: [], moved: [], marks: 0, blank: 0 });
  window.__seen = fresh();
  window.__take = () => { const s = window.__seen; window.__seen = fresh(); last = undefined; return s; };
  let last;
  const look = () => {
    const s = window.__seen, motion = document.documentElement?.dataset.motion;
    if (motion && motion !== last) s.motions.push(motion);
    last = motion;
    for (const a of document.getAnimations?.() ?? []) {
      const p = a.effect?.pseudoElement ?? "";
      if (p.startsWith("::view-transition") && a.animationName && !a.animationName.startsWith("-ua") && !s.moved.includes(p)) s.moved.push(p);
      if ((p === "::before" || p === "::after") && !a.animationName) s.marks++;
    }
    if (motion) {
      const app = document.querySelector(".app")?.cloneNode(true);
      for (const el of app?.querySelectorAll(".app-ribbon, .ask-fab, .loading, .site-header") ?? []) el.remove();
      if (app && !app.textContent.trim()) s.blank++;
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);` });
const seen = (page: Page) => page.evaluate(() => (window as any).__take()) as Promise<{ motions: string[]; moved: string[]; marks: number; blank: number }>;
/** every animation at this pace, as DevTools' own slider does */
async function slow(page: Page, rate: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: rate });
}
