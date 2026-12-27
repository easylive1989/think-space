import type { Page } from "playwright-core";
import { answer, equal, eventually, visible } from "../assert";
import { card, createSpace, putElements } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** A list makes room when something is taken out, put in or moved (docs/adr/0118-lists-make-room.md): at once in the page, then drawn. */
export async function run(h: Harness) {
  const post = async (path: string, body: unknown) => (await (await h.api(path, { method: "POST", body: JSON.stringify(body) })).json()) as { id: string };
  const text = "習慣是複利，每天進步一點點。".repeat(12);
  for (let i = 1; i <= 6; i++) await post("/api/inbox/articles", { title: `頭條 ${i}`, body: text, source: "早報" });
  const folder = await post("/api/folders", { name: "讀書筆記" });
  for (const title of ["甲", "乙"]) await post("/api/articles", { title, body: text, folderId: folder.id });
  await post("/api/articles", { title: "丙", body: text });
  const board = await createSpace(h, "讀書會");
  await putElements(h, board, [card("sticky", "便利貼一", { x: 0, y: 0 }), card("sticky", "便利貼二", { x: 400, y: 0 })]);
  for (const name of ["第二塊", "第三塊"]) await createSpace(h, name);

  const page = await h.newPage({ loggedIn: true, motion: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await watch(page);
  const took = () => page.evaluate(() => (window as any).__take()) as Promise<{ slid: string[]; faded: string[] }>;
  const titles = () => page.locator(".inbox-item:not([data-leaving]) .inbox-title").allInnerTexts();
  const stillNow = () => eventually(() => page.evaluate(() => document.querySelectorAll("[data-leaving]").length), 0, "nothing left behind", 3000);

  // 1. 略過: gone at once though the server is slow, the rest slides up; 復原 puts it back where it was
  await page.goto(`${h.baseUrl}/inbox`);
  await eventually(() => page.locator(".inbox-item").count(), 6, "the list");
  const before = await titles();
  await page.route("**/api/inbox/*/skip", async (r) => { await new Promise((ok) => setTimeout(ok, 1200)); await r.continue(); });
  await took();
  await page.locator(".inbox-item").nth(1).getByRole("button", { name: "略過" }).click();
  equal(await titles(), before.filter((_, i) => i !== 1), "one fewer at once");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/make-room-skip.png` });
  await stillNow();
  equal((await took()).slid.includes("inbox-item"), true, "the rest makes room");
  await page.getByRole("button", { name: "復原" }).click();
  await eventually(titles, before, "back where it was");
  await stillNow();
  const back = await took();
  equal([back.slid.includes("inbox-item"), back.faded.includes("inbox-item")], [true, true], "room is made for it");
  await page.unroute("**/api/inbox/*/skip");
  // the server says no: it is back, and says so
  await page.route("**/api/inbox/*/skip", (r) => r.fulfill({ status: 500, body: "{}" }));
  await page.locator(".inbox-item").nth(2).getByRole("button", { name: "略過" }).click();
  await visible(page.locator(".inbox-item [role=alert]"));
  equal(await titles(), before, "a refused skip is back in its place");
  await page.unroute("**/api/inbox/*/skip");
  // from inside the article: the list has it no more, and offers 復原
  await page.locator(".inbox-title").first().click();
  await visible(page.locator(".article-read"));
  await page.getByRole("button", { name: "略過" }).filter({ visible: true }).first().click();
  await visible(page.locator(".toast.inbox-skipped"));
  equal(await titles(), before.slice(1), "skipped from the article");
  // put in 文件: a notice, and the list is not pushed down by it
  const top = await page.locator(".inbox-list").evaluate((el) => el.getBoundingClientRect().top + scrollY);
  await page.locator(".inbox-item").first().getByRole("button", { name: /放到文件/ }).click();
  await page.getByRole("menuitem").first().click();
  await visible(page.locator(".toast.inbox-saved"));
  equal(await page.locator(".inbox-list").evaluate((el) => el.getBoundingClientRect().top + scrollY), top, "the list stays where it is");

  // 2. the tree: a folder opens and folds, and what is under it slides
  await page.goto(`${h.baseUrl}/read`);
  const row = page.locator(".tree-row.tree-folder", { hasText: "讀書筆記" });
  await visible(row);
  const had = await page.locator(".tree-row").count();
  await took();
  await row.click();
  await eventually(() => page.locator(".tree-row:not([data-leaving])").count(), had + 2, "open");
  await row.click();
  await eventually(() => page.locator(".tree-row:not([data-leaving])").count(), had, "folded");
  await stillNow();
  equal((await took()).faded.includes("tree-row"), true, "its rows come in");

  // 3. a board deleted from the shelf
  await page.goto(`${h.baseUrl}/spaces`);
  await eventually(() => page.locator(".board-row[data-id]").count(), 3, "three boards");
  await took();
  await page.locator(".board-row").first().getByRole("button", { name: /^編輯/ }).click();
  await page.getByRole("button", { name: "刪除白板" }).click();
  await answer(page);
  await eventually(() => page.locator(".board-row[data-id]").count(), 2, "one fewer");
  await stillNow();
  equal((await took()).slid.includes("space-row"), true, "the others take its place");

  // 4. the card wall's filter; typing in it moves nothing
  await page.goto(`${h.baseUrl}/cards`);
  await visible(page.locator(".wall-card"));
  await page.getByRole("searchbox").first().fill("便利貼一");
  await took();
  await eventually(() => page.locator(".wall-card").count(), 1, "found");
  equal(await took(), { slid: [], faded: [] }, "nothing moves as it is typed");
  equal(errors, [], "no errors");
  await page.context().close();
}

/** every frame: what slides, and what fades in */
const watch = (page: Page) => page.addInitScript({ content: `
  const fresh = () => ({ slid: [], faded: [] });
  window.__seen = fresh();
  window.__take = () => { const s = window.__seen; window.__seen = fresh(); return s; };
  const look = () => {
    for (const a of document.getAnimations?.() ?? []) {
      const el = a.effect?.target;
      if (!el || a.animationName || a.transitionProperty || a.effect.pseudoElement || el.closest("[data-leaving]")) continue;
      const first = a.effect.getKeyframes()[0], of = window.__seen[first.transform ? "slid" : "faded"];
      if (!of.includes(el.classList[0])) of.push(el.classList[0]);
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);` });
