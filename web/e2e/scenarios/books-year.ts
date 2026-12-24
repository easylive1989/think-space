import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import type { Harness } from "../harness";

/**
 * The 書庫's year card (books/YearCard.tsx): how many books were finished this year and in each month of it, the
 * books of a year or a month on the shelf, other years, and none of it for a visitor. The page's clock is set to
 * 2026-08-15 in Taipei, so some months are still to come
 */
export async function run(h: Harness) {
  type Listed = { id: string; version: number };
  const add = async (title: string, fields: { category?: string; percent?: number; finishedMonth?: string } = {}) => {
    const book = (await (await h.api("/api/listed-books", { method: "POST", body: JSON.stringify({ title, category: fields.category ?? "思維模型" }) })).json()) as Listed;
    if (fields.percent !== undefined || fields.finishedMonth) {
      const res = await h.api(`/api/listed-books/${book.id}`, { method: "PATCH", body: JSON.stringify({ base: book.version, percent: fields.percent ?? 100, finishedMonth: fields.finishedMonth }) });
      if (!res.ok) throw new Error(`could not finish ${title}: ${res.status}`);
    }
    return book;
  };
  const at = async (page: Page, iso = "2026-08-15T12:00:00+08:00") => { await page.clock.setFixedTime(new Date(iso)); return page; };
  const owner = await at(await h.newPage({ loggedIn: true }));
  const card = owner.getByRole("region", { name: /年讀完$/ });
  const bar = (month: string) => owner.getByRole("button", { name: new RegExp(`^${month}讀完 \\d+ 本$`) });
  const path = () => new URL(owner.url()).pathname + new URL(owner.url()).search;
  const titles = () => owner.locator(".book-section .book-row .book-title").allTextContents();

  // 7. no book has a month it was finished: no card
  await add("還沒讀");
  await add("讀一半", { percent: 40 });
  await owner.goto(`${h.baseUrl}/books`);
  await visible(owner.getByRole("heading", { name: "書庫", level: 1 }));
  await visible(owner.locator(".book-row", { hasText: "讀一半" }));
  equal(await owner.locator(".year-card").count(), 0, "no card while no book has a month");

  await add("清單革命", { finishedMonth: "2026-03" });
  await add("恆毅力", { finishedMonth: "2026-03", category: "自我進化" });
  await add("體驗經濟時代", { finishedMonth: "2026-07", category: "商業策略" });
  await add("去年一", { finishedMonth: "2025-01" });
  await add("去年二", { finishedMonth: "2025-08" });
  await add("去年三", { finishedMonth: "2025-11" });
  await add("前年", { finishedMonth: "2024-05" });

  // 1. this year's count, a bar a month; the months still to come cannot be pressed
  await owner.goto(`${h.baseUrl}/books`);
  await visible(card);
  await visible(card.getByRole("heading", { name: "2026 年讀完" }));
  equal((await card.locator(".year-card-total").textContent())?.replace(/\s+/g, " ").trim(), "3 本", "three books this year");
  const labels = await card.getByRole("group", { name: "2026 年每個月讀完幾本" }).getByRole("button").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  equal(labels, ["2026年1月讀完 0 本", "2026年2月讀完 0 本", "2026年3月讀完 2 本", "2026年4月讀完 0 本", "2026年5月讀完 0 本", "2026年6月讀完 0 本",
    "2026年7月讀完 1 本", "2026年8月讀完 0 本", "2026年9月讀完 0 本", "2026年10月讀完 0 本", "2026年11月讀完 0 本", "2026年12月讀完 0 本"], "a bar a month");
  equal(await bar("2026年3月").isEnabled(), true, "a month with books can be pressed");
  equal(await bar("2026年9月").isDisabled(), true, "a month to come cannot");
  equal(await bar("2026年9月").getAttribute("class"), "year-bar future", "and is drawn dashed");
  equal(await card.locator(".year-labels .now").textContent(), "8月8", "this month is marked");

  // 2. last year by this month and in all, and the books being read
  equal(await card.locator(".year-card-compare").textContent(), "去年同期 2 本 · 去年全年 3 本 · 正在讀 1 本", "compared with last year");

  // 6. a bar's titles show over it on a hover and on a keyboard focus
  await bar("2026年3月").hover();
  await visible(bar("2026年3月").locator(".year-tip"));
  equal(await bar("2026年3月").locator(".year-tip span").allTextContents(), ["恆毅力", "清單革命"], "the month's titles");
  await owner.mouse.move(0, 0);
  await bar("2026年7月").focus();
  await owner.keyboard.press("Shift+Tab");
  await owner.keyboard.press("Tab");
  await visible(bar("2026年7月").locator(".year-tip"));

  // 3. 看這 N 本: only this year's books, the latest first, in the address; 顯示全部的書 goes back
  await card.getByRole("button", { name: "看這 3 本" }).click();
  await eventually(async () => path(), "/books?finished=2026", "the year is in the address");
  await visible(owner.getByRole("status").getByText("只看 2026 年讀完的 3 本，新的在前"));
  await eventually(titles, ["體驗經濟時代", "恆毅力", "清單革命"], "this year's books, the latest first");
  equal(await card.getByRole("button", { name: "看這 3 本" }).getAttribute("aria-pressed"), "true", "the button is pressed");
  equal(await owner.getByRole("radio", { name: "全部" }).getAttribute("aria-checked"), "false", "no category is chosen");
  await owner.reload();
  await eventually(titles, ["體驗經濟時代", "恆毅力", "清單革命"], "kept after a reload");
  await owner.getByRole("button", { name: "顯示全部的書" }).click();
  await eventually(async () => path(), "/books", "back to the whole shelf");
  await visible(owner.locator(".book-row", { hasText: "還沒讀" }));

  // 4. a month's bar: only that month's books; pressed again, the whole shelf
  await bar("2026年3月").click();
  await eventually(async () => path(), "/books?finished=2026-03", "the month is in the address");
  await visible(owner.getByRole("status").getByText("只看 2026年3月讀完的 2 本"));
  await eventually(titles, ["恆毅力", "清單革命"], "March's books");
  equal(await bar("2026年3月").getAttribute("aria-pressed"), "true", "its bar is pressed");
  await bar("2026年3月").click();
  await eventually(async () => path(), "/books", "pressed again, the whole shelf");

  // 8. the card is the whole shelf's: a search and a category do not change it
  await owner.getByLabel("搜尋書名或作者").fill("清單");
  await visible(owner.locator(".book-row", { hasText: "清單革命" }));
  await gone(owner.locator(".book-row", { hasText: "還沒讀" }));
  equal(await card.getByRole("button", { name: "看這 3 本" }).count(), 1, "a search does not change the count");
  await owner.getByLabel("搜尋書名或作者").fill("");
  await owner.getByRole("radio", { name: /^商業策略/ }).click();
  await visible(card.getByRole("button", { name: "看這 3 本" }));

  // 5. other years: ‹ ›, in the address; none before the first year a book was finished, none after this one
  await owner.goto(`${h.baseUrl}/books`);
  equal(await card.getByRole("button", { name: "後一年" }).isDisabled(), true, "no year after this one");
  await card.getByRole("button", { name: "前一年" }).click();
  await visible(card.getByRole("heading", { name: "2025 年讀完" }));
  await eventually(async () => path(), "/books?year=2025", "the year is in the address");
  equal(await card.locator(".year-card-compare").textContent(), "比 2024 年多 2 本", "a past year is compared with the one before");
  await owner.reload();
  await visible(card.getByRole("heading", { name: "2025 年讀完" }));
  await card.getByRole("button", { name: "前一年" }).click();
  await visible(card.getByRole("heading", { name: "2024 年讀完" }));
  equal(await card.getByRole("button", { name: "前一年" }).isDisabled(), true, "none before the first year");
  equal(await card.locator(".year-card-compare").count(), 0, "nothing to compare the first year with");
  await card.getByRole("button", { name: "後一年" }).click();
  await card.getByRole("button", { name: "後一年" }).click();
  await visible(card.getByRole("heading", { name: "2026 年讀完" }));
  await eventually(async () => path(), "/books", "this year needs no address");

  // 7. a year without a book finished yet: 0, still compared with the year before
  const later = await at(await h.newPage({ loggedIn: true }), "2027-02-10T12:00:00+08:00");
  await later.goto(`${h.baseUrl}/books`);
  const laterCard = later.getByRole("region", { name: "2027 年讀完" });
  await visible(laterCard);
  equal((await laterCard.locator(".year-card-total").textContent())?.replace(/\s+/g, " ").trim(), "0 本", "none yet");
  equal(await laterCard.locator(".year-card-compare").textContent(), "去年同期 0 本 · 去年全年 3 本 · 正在讀 1 本", "compared with last year");
  equal(await laterCard.getByRole("button", { name: /^看這/ }).count(), 0, "no books to show");
  await later.context().close();

  // 9. a phone: the card stacked, a month a number, nothing wider than the screen
  const phone = await at(await h.newPage({ loggedIn: true, device: "phone" }));
  await phone.goto(`${h.baseUrl}/books`);
  const phoneCard = phone.getByRole("region", { name: "2026 年讀完" });
  await visible(phoneCard);
  equal(await phoneCard.locator(".year-labels .short").first().isVisible(), true, "months are numbers");
  equal(await phoneCard.locator(".year-labels .long").first().isVisible(), false, "not names");
  const box = await phoneCard.boundingBox();
  const sum = await phoneCard.locator(".year-card-sum").boundingBox();
  const months = await phoneCard.locator(".year-months").boundingBox();
  equal(!!(box && sum && months && months.y >= sum.y + sum.height - 1), true, "the bars are under the count");
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "nothing scrolls sideways");
  await phone.context().close();

  // 10. a visitor: no card, and nothing of the shelf asked for
  const visitor = await h.newPage();
  const asked: string[] = [];
  visitor.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/")) asked.push(u.pathname); });
  await visitor.goto(`${h.baseUrl}/books`);
  await visible(visitor.getByText("書庫只有擁有者能使用。"));
  equal(await visitor.locator(".year-card").count(), 0, "a visitor has no card");
  equal(asked.filter((p) => p !== "/api/auth/me"), [], "a visitor asks the server for nothing but who they are");
  await visitor.context().close();
}
