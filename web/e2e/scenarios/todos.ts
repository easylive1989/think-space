import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/**
 * 待辦 (docs/superpowers/specs/2026-12-30-review-todos-design.md): a list of its own in the inbox, a sentence each. Added
 * by hand, done or dropped and back again; what one tab changed another does not write over; and the same on a phone.
 */
export async function run(h: Harness) {
  const page = await h.newPage({ loggedIn: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // (the picture shown while the page loads fades out first; a desktop's at two pixels a point, as a phone's are)
  const shot = async (name: string, p = page) => {
    if (!SHOTS) return;
    await p.waitForTimeout(800);
    const cdp = p.viewportSize()!.width > 800 ? await p.context().newCDPSession(p) : null;
    await cdp?.send("Emulation.setDeviceMetricsOverride", { ...p.viewportSize()!, deviceScaleFactor: 2, mobile: false });
    await p.screenshot({ path: `${SHOTS}/todos-${name}.png` });
    await cdp?.send("Emulation.clearDeviceMetricsOverride");
  };
  const texts = (p: Page) => p.locator(".todo-text").allInnerTexts();
  const card = (p: Page, text: string) => p.locator(".inbox-item", { hasText: text });
  const row = (p: Page) => p.getByRole("navigation", { name: "訂閱" }).getByRole("link", { name: /^待辦/ });
  const add = async (p: Page, text: string) => {
    await p.getByRole("textbox", { name: "新增一件想做的事" }).fill(text);
    await p.keyboard.press("Enter");
    await visible(card(p, text));
  };

  // 1. from the inbox's side column: nothing yet; two added are there after a reload, the newest first, and counted
  await page.goto(`${h.baseUrl}/inbox`);
  await row(page).click();
  await page.waitForURL(/\/inbox\/todos$/);
  await visible(page.getByText("現在沒有待辦"));
  await shot("empty");
  await add(page, "把第三章的流程畫成一張圖");
  await add(page, "比較兩本書怎麼講習慣");
  equal(await page.getByRole("textbox", { name: "新增一件想做的事" }).inputValue(), "", "the field is empty for the next one");
  await page.reload();
  await eventually(() => texts(page), ["比較兩本書怎麼講習慣", "把第三章的流程畫成一張圖"], "both are there still, the newest first");
  equal(await row(page).locator(".inbox-side-count").innerText(), "2", "counted in the side column");
  await visible(page.getByText("2 件", { exact: true }));
  equal(await page.locator('[data-area="inbox"] .ribbon-badge').count(), 0, "not in the ribbon's count of what is to be read");
  await shot("open");

  // 2. 做完了 and 不做了 take one out; 復原 in the notice, or in 已結束, brings it back
  await card(page, "第三章").getByRole("button", { name: "做完了" }).click();
  await gone(card(page, "第三章"));
  const notice = page.locator(".toast", { hasText: "做完了：把第三章的流程畫成一張圖" });
  await visible(notice);
  await shot("done");
  await notice.getByRole("button", { name: "復原" }).click();
  await eventually(() => texts(page), ["比較兩本書怎麼講習慣", "把第三章的流程畫成一張圖"], "back in its place");
  await card(page, "第三章").getByRole("button", { name: "做完了" }).click();
  await gone(card(page, "第三章"));
  await card(page, "兩本書").getByRole("button", { name: "不做了" }).click();
  await visible(page.getByText("現在沒有待辦"));
  await page.getByRole("link", { name: "已結束" }).click();
  await eventually(() => texts(page), ["比較兩本書怎麼講習慣", "把第三章的流程畫成一張圖"], "both ended, the last first");
  equal((await card(page, "第三章").locator(".inbox-meta").innerText()).startsWith("做完了 · "), true, "says it was done, and when");
  equal((await card(page, "兩本書").locator(".inbox-meta").innerText()).startsWith("不做了 · "), true, "says it was dropped");
  //    a sentence on what came of it, there after a reload
  await card(page, "第三章").getByRole("button", { name: "留一句結果" }).click();
  await page.getByRole("textbox", { name: "結果" }).fill("三個框就夠了");
  await page.keyboard.press("Enter");
  await visible(page.locator(".todo-result", { hasText: "三個框就夠了" }));
  await page.reload();
  await visible(card(page, "第三章").locator(".todo-result", { hasText: "三個框就夠了" }));
  await shot("ended");
  await card(page, "兩本書").getByRole("button", { name: "復原" }).click();
  await gone(card(page, "兩本書"));
  await page.getByRole("link", { name: "要做的" }).click();
  await eventually(() => texts(page), ["比較兩本書怎麼講習慣"], "the dropped one is to be done again");

  // 3. two tabs: the one changed later is told, writes nothing, and shows what the first left
  const other = await page.context().newPage();
  await other.goto(`${h.baseUrl}/inbox/todos`);
  await visible(card(other, "兩本書"));
  await card(page, "兩本書").getByRole("button", { name: "做完了" }).click();
  await gone(card(page, "兩本書"));
  await card(other, "兩本書").getByRole("button", { name: "不做了" }).click();
  await visible(other.getByRole("alert").filter({ hasText: "在別的地方改過了" }));
  await shot("conflict", other);
  await visible(other.getByText("現在沒有待辦"));
  const ended = await (await h.api("/api/todos?state=ended")).json() as { text: string; state: string }[];
  equal(ended.map((t) => [t.text, t.state]), [["比較兩本書怎麼講習慣", "done"], ["把第三章的流程畫成一張圖", "done"]], "the first change stands");

  // 4. not saved: said, and what was typed stays
  await page.route("**/api/todos", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()));
  await page.getByRole("textbox", { name: "新增一件想做的事" }).fill("斷線時寫的");
  await page.keyboard.press("Enter");
  await visible(page.getByRole("alert").filter({ hasText: "沒有存成功" }));
  equal(await page.getByRole("textbox", { name: "新增一件想做的事" }).inputValue(), "斷線時寫的", "the words are still in the field");
  await page.unroute("**/api/todos");
  await page.keyboard.press("Enter");
  await visible(card(page, "斷線時寫的"));

  // 5. a phone: 待辦 is in the drawer, the page never scrolls sideways
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/inbox`);
  await phone.locator(".inbox-side-open").click();
  await visible(row(phone));
  await shot("phone-drawer", phone);
  await row(phone).click();
  await visible(phone.getByRole("heading", { name: "待辦", exact: true }));
  await add(phone, `一句很長的待辦${"，還有後面的話".repeat(6)}`);
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no sideways scrolling");
  await shot("phone", phone);

  equal(errors, [], "no page errors");
}
