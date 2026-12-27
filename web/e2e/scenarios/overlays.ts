import type { Page } from "playwright-core";
import { answer, equal, eventually, gone, visible } from "../assert";
import { createSpace } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** What floats over the page comes and goes with a motion, and is gone at once for whoever goes on (docs/adr/0117-overlays.md). */
export async function run(h: Harness) {
  const post = async (path: string, body: unknown) => (await (await h.api(path, { method: "POST", body: JSON.stringify(body) })).json()) as { id: string };
  const text = "習慣是複利，每天進步一點點，一年之後就是很大的差別。".repeat(12);
  for (const title of ["頭條", "副刊"]) await post("/api/inbox/articles", { title, body: text, source: "早報" });
  const article = await post("/api/articles", { title: "原子習慣", body: text });
  await createSpace(h, "讀書會");

  const page = await h.newPage({ loggedIn: true, motion: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await watch(page);
  const took = () => page.evaluate(() => (window as any).__take()) as Promise<{ came: string[]; went: string[] }>;
  const noneLeft = () => eventually(() => page.locator("[data-leaving]").count(), 0, "nothing of it stays in the page", 2000);
  /** the picture of what went is drawn a frame after it is gone */
  const pictured = (of: string) => page.waitForFunction((c) => (window as any).__seen.went.includes(c), of, { timeout: 5000 });
  /** its entrance has begun: closed before that, there is none to see */
  const entered = (by: string) => page.waitForFunction((n) => (window as any).__seen.came.includes(n), by, { timeout: 5000 });
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "");

  // 1. a menu: out of its button, and a picture of it fades; the focus is on the button at once
  await page.goto(`${h.baseUrl}/read/${article.id}`);
  const more = page.getByRole("button", { name: "更多動作" });
  await more.click();
  await visible(page.getByRole("menu"));
  await entered("menu-in");
  await page.keyboard.press("Escape");
  equal([await page.getByRole("menu").count(), await focused()], [0, "更多動作"], "the menu is closed as Escape is pressed");
  await pictured("menu-list");
  await noneLeft();
  let got = await took();
  equal([got.came.includes("menu-in"), got.went], [true, ["menu-list"]], "the menu comes and goes");

  // 2. the site's own question: 取消 has the focus, Escape is a no, and the focus goes back
  await more.click();
  await page.getByRole("menuitem", { name: "刪除" }).click();
  const asked = page.locator("dialog.trash-confirm[open]:not([data-leaving])");
  await visible(asked);
  await entered("overlay-in");
  if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/overlay-confirm.png` }); }
  equal(await focused(), "取消", "取消 has the focus");
  await page.keyboard.press("Escape");
  await gone(asked);
  equal(await focused(), "更多動作", "back where it was asked from");
  await pictured("modal");
  await noneLeft();
  got = await took();
  equal([got.came.includes("overlay-in"), got.went.includes("modal")], [true, true], "the question comes and goes");
  equal((await h.api(`/api/articles/${article.id}`)).status, 200, "Escape deletes nothing");
  await more.click();
  await page.getByRole("menuitem", { name: "刪除" }).click();
  equal((await answer(page)).includes("垃圾桶"), true, "it says where the article goes");
  await eventually(async () => (await h.api(`/api/articles/${article.id}`)).status, 404, "deleted after a yes");

  // 3. search and 問 AI, and typing into search as it opens
  await page.goto(`${h.baseUrl}/spaces`);
  await visible(page.locator(".board-link"));
  await page.keyboard.press("Control+k");
  await page.keyboard.type("讀書");
  await eventually(() => page.locator(".search-dialog input").first().inputValue(), "讀書", "typed as it opened");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await gone(page.locator(".search-dialog:not([data-leaving])"));
  await noneLeft();
  await page.locator(".ask-fab").click();
  await visible(page.locator(".ask-dialog[open]"));
  await page.keyboard.press("Escape");
  await eventually(() => page.locator(".ask-dialog").evaluateAll((all) => all.some((d) => d.checkVisibility())), false, "問 AI is gone");
  // 4. a form over the page
  await page.getByRole("button", { name: "新增白板", exact: true }).first().click();
  await visible(page.getByRole("dialog", { name: "新增白板" }));
  await page.keyboard.press("Escape");
  await gone(page.getByRole("dialog", { name: "新增白板" }));
  await noneLeft();

  // 5. a notice from the bottom
  await page.goto(`${h.baseUrl}/inbox`);
  await took();
  await page.locator(".inbox-item").first().getByRole("button", { name: "略過" }).click();
  await visible(page.locator(".toast.inbox-skipped"));
  await entered("overlay-in");
  await page.locator(".toast.inbox-skipped").getByRole("button", { name: "復原" }).click();
  await gone(page.locator(".toast.inbox-skipped:not([data-leaving])"));
  await pictured("toast");
  await noneLeft();
  got = await took();
  equal([got.came.includes("overlay-in"), got.went.includes("toast")], [true, true], "the notice comes and goes");
  equal(errors, [], "no errors");
  await page.context().close();

  // 6. a phone's drawer slides in and out; the focus goes with it
  const phone = await h.newPage({ loggedIn: true, motion: true, device: "phone" });
  await watch(phone);
  await phone.goto(`${h.baseUrl}/inbox`);
  await visible(phone.locator(".inbox-item"));
  await phone.evaluate(() => (window as any).__take());
  await phone.getByRole("button", { name: "訂閱清單", exact: true }).click();
  await visible(phone.locator(".inbox-side"));
  await eventually(() => phone.evaluate(() => document.documentElement.dataset.motion ?? "still"), "still", "open");
  equal(((await phone.evaluate(() => (window as any).__take())) as { came: string[] }).came.includes("side-out"), true, "the drawer slides in");
  await phone.keyboard.press("Escape");
  await eventually(() => phone.locator(".inbox-side").isVisible(), false, "closed");
  await eventually(() => phone.evaluate(() => document.documentElement.dataset.motion ?? "still"), "still", "still again");
  equal(((await phone.evaluate(() => (window as any).__take())) as { came: string[] }).came.includes("side-out"), true, "and out");
  await phone.context().close();

  // 7. asked for less motion: none of it moves, and nothing is left behind for a moment
  const plain = await h.newPage({ loggedIn: true });
  await watch(plain);
  await plain.goto(`${h.baseUrl}/spaces`);
  await plain.getByRole("button", { name: "新增白板", exact: true }).first().click();
  await visible(plain.getByRole("dialog", { name: "新增白板" }));
  await plain.keyboard.press("Escape");
  await gone(plain.getByRole("dialog", { name: "新增白板" }));
  equal(await plain.evaluate(() => (window as any).__take()), { came: [], went: [] }, "less motion");
  await plain.context().close();
}

/** every frame: the entrances that run, and the pictures of what went */
const watch = (page: Page) => page.addInitScript({ content: `
  const fresh = () => ({ came: [], went: [] });
  window.__seen = fresh();
  window.__take = () => { const s = window.__seen; window.__seen = fresh(); return s; };
  // (one so short that no frame of a slow machine saw it is heard of all the same)
  document.addEventListener("animationstart", (e) => { if (/^(menu-in|overlay-in|sheet-in|side-out|ask-rise)/.test(e.animationName) && !window.__seen.came.includes(e.animationName)) window.__seen.came.push(e.animationName); }, true);
  new MutationObserver((all) => {
    for (const m of all) for (const el of m.addedNodes) if (el.dataset && "leaving" in el.dataset && !window.__seen.went.includes(el.classList[0])) window.__seen.went.push(el.classList[0]);
  }).observe(document, { childList: true, subtree: true });
  const look = () => {
    const s = window.__seen;
    for (const a of document.getAnimations?.() ?? []) if (/^(menu-in|overlay-in|sheet-in|side-out|ask-rise)/.test(a.animationName ?? "") && !s.came.includes(a.animationName)) s.came.push(a.animationName);
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);` });
