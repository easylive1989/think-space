import type { Locator, Page } from "playwright-core";
import { equal, eventually, visible } from "../assert";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** The side column stays where it was scrolled to while what is beside it changes (docs/adr/0114-back-to-where-it-was.md). */
export async function run(h: Harness) {
  const post = async (path: string, body: unknown) => (await (await h.api(path, { method: "POST", body: JSON.stringify(body) })).json()) as { id: string };
  const name = (i: number) => `來源 ${String(i).padStart(2, "0")}`;
  const long = Array.from({ length: 60 }, (_, i) => `第 ${i} 段。習慣是複利，每天進步一點點。`).join("\n\n");
  for (let i = 1; i <= 50; i++) await post("/api/inbox/articles", { title: `${name(i)}的文章`, body: long, source: name(i) });
  const notes: string[] = [];
  for (let i = 1; i <= 50; i++) notes.push((await post("/api/articles", { title: `筆記 ${String(i).padStart(2, "0")}`, body: long })).id);

  const topOf = (el: Locator) => () => el.evaluate((e) => Math.round(e.scrollTop));
  /** scrolled so that `row` is in the middle: where the column is then */
  const scrollTo = async (page: Page, side: Locator, row: Locator) => {
    await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(200);
    const top = await topOf(side)();
    equal(top > 200, true, `the column is long enough to scroll (${top})`);
    return top;
  };
  /** there now, and still there once everything has been read */
  const stays = async (page: Page, side: Locator, top: number, what: string) => {
    equal(await topOf(side)(), top, what);
    await page.waitForTimeout(500);
    equal(await topOf(side)(), top, `${what}, and stays there`);
  };

  // 1. 收件匣 on a wide screen: a source, another, an article of it, ‹ and the browser's back
  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/inbox`);
  const side = page.locator(".inbox-side");
  const row = (i: number) => side.getByRole("link", { name: new RegExp(name(i)) });
  const heading = (i: number) => page.getByRole("heading", { level: 1, name: name(i) });
  await visible(row(40));
  const at = await scrollTo(page, side, row(40));
  await row(40).click();
  await visible(heading(40));
  await stays(page, side, at, "a source picked");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/side-stays-inbox.png` });
  await row(43).click();
  await visible(heading(43));
  await stays(page, side, at, "another picked");
  await page.locator(".inbox-title", { hasText: `${name(43)}的文章` }).click();
  await visible(page.locator(".article-read"));
  await stays(page, side, at, "an article opened");
  const further = await scrollTo(page, side, row(30));
  await page.getByRole("link", { name: `回到${name(43)}` }).or(page.locator(".inbox-back")).first().click();
  await visible(heading(43));
  await stays(page, side, further, "‹ back to the source");
  await page.goBack();
  await visible(page.locator(".article-read"));
  await stays(page, side, further, "the browser's back");

  // 2. another area and back: where it was
  await page.locator('.app-ribbon [data-area="books"]').click();
  await eventually(() => new URL(page.url()).pathname, "/books", "the books");
  await page.goBack();
  await visible(page.locator(".article-read"));
  await eventually(topOf(side), further, "back from another area");

  // 3. 文件: the tree, from one note to the next
  await page.goto(`${h.baseUrl}/read/${notes[0]}`);
  const tree = page.locator(".reader-tree");
  const note = tree.getByText("筆記 25", { exact: true });
  await visible(note);
  const treeAt = await scrollTo(page, tree, note);
  await note.click();
  await visible(page.getByRole("heading", { level: 1, name: "筆記 25" }));
  await stays(page, tree, treeAt, "a note picked in the tree");
  await page.context().close();

  // 4. a phone: the column is over the page, closes as a source is picked, and is where it was when opened again
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/inbox`);
  const toggle = phone.locator(".inbox-toggle-row .side-toggle");
  await toggle.click();
  const drawer = phone.locator(".inbox-side");
  const its = drawer.getByRole("link", { name: new RegExp(name(40)) });
  await visible(its);
  const drawerAt = await scrollTo(phone, drawer, its);
  await its.click();
  await visible(phone.getByRole("heading", { level: 1, name: name(40) }));
  await toggle.click();
  await visible(its);
  await stays(phone, drawer, drawerAt, "phone: opened again");
  await phone.context().close();
}
