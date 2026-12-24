import type { Page } from "playwright-core";
import { equal, eventually, visible } from "../assert";
import type { Harness } from "../harness";

const CJK = /[㐀-鿿豈-﫿　-〿＀-￯]/;

/** the site's own words on a page, less the language menu's names (each language is named in itself) */
async function chineseOn(page: Page): Promise<string[]> {
  const text = await page.evaluate(() => {
    const clone = document.body.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("option[lang], script, style").forEach((el) => el.remove());
    document.body.append(clone);
    clone.style.position = "absolute";
    // and the names only a screen reader or a hover says
    const named = [...clone.querySelectorAll("[aria-label], [title], [placeholder], [alt]")].flatMap((el) =>
      ["aria-label", "title", "placeholder", "alt"].map((a) => el.getAttribute(a)).filter((v): v is string => !!v));
    const words = [clone.innerText, ...named].join("\n");
    clone.remove();
    return words;
  });
  return text.split("\n").filter((line) => CJK.test(line));
}

/** nothing wider than the screen: no sideways scrolling */
async function fitsWidth(page: Page, what: string) {
  const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  if (scroll > width) throw new Error(`${what}: ${scroll}px wide on a ${width}px screen`);
}

/**
 * The site in English (i18n Task 6, docs/superpowers/plans/2026-11-27-i18n-task6.md): a browser that asks for
 * English gets English, 設定 › 閱讀 › 語言 chooses it on this device, dates follow it, and it fits a phone.
 */
export async function run(h: Harness) {
  const res = await h.api("/api/articles", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Notes on reading", body: "Reading is for thinking." }),
  });
  const { id } = (await res.json()) as { id: string };

  // 1. a browser in English: the navigation and the main pages are in English
  const en = await h.newPage({ loggedIn: true, locale: "en-US" });
  await en.goto(`${h.baseUrl}/spaces`);
  const ribbon = en.getByRole("navigation", { name: "Navigation" });
  for (const name of ["Inbox", "Documents", "Library", "Boards", "Cards"]) await visible(ribbon.getByRole("link", { name, exact: true }));
  equal(await en.evaluate(() => document.documentElement.lang), "en", "<html lang>");
  for (const path of ["/", "/spaces", "/inbox", "/books", "/cards", "/search", "/settings", "/settings/reading", "/settings/ai", `/read/${id}`]) {
    await en.goto(`${h.baseUrl}${path}`);
    await en.waitForLoadState("networkidle");
    equal((await chineseOn(en)).join(" | "), "", `Chinese on ${path}`);
    if (process.env.E2E_SHOTS) await en.screenshot({ path: `${process.env.E2E_SHOTS}/i18n${path.replace(/\W+/g, "-")}.png` });
  }

  // Cloudflare (生圖, 2026-11-30): its key row, its two fields and the picture models are in English
  await en.goto(`${h.baseUrl}/settings/ai`);
  await en.getByRole("button", { name: "Set Cloudflare API Token" }).click();
  await visible(en.getByLabel("Account ID", { exact: true }));
  await visible(en.getByLabel("API Token", { exact: true }));
  await visible(en.getByText("Used only for images.", { exact: false }));
  const pictures = en.getByLabel("Image model", { exact: true });
  equal(await pictures.locator("optgroup").nth(1).getAttribute("label"), "Cloudflare (no key set)", "the Cloudflare group");
  equal((await pictures.locator("optgroup").nth(1).locator("option").allTextContents()), ["FLUX.1 Schnell (recommended, faster)", "Stable Diffusion XL"], "the Cloudflare models");
  equal((await pictures.locator("option").allTextContents()).filter((o) => CJK.test(o)), [], "no Chinese among the picture models");
  equal((await chineseOn(en)).join(" | "), "", "Chinese on the Cloudflare key form");
  if (process.env.E2E_SHOTS) await en.screenshot({ path: `${process.env.E2E_SHOTS}/i18n-cloudflare.png`, fullPage: true });

  // longer names still fit: the ribbon's, and the tabs beside an article
  const clipped = (sel: string) => en.locator(sel).evaluateAll((els) =>
    els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent));
  await en.goto(`${h.baseUrl}/read/${id}`);
  await visible(en.getByRole("tab", { name: /^Mentioned by/ }));
  equal((await clipped(".ribbon-item")).join(", "), "", "ribbon names that do not fit");
  equal((await clipped(".side-tabs button")).join(", "), "", "tabs that do not fit");
  const tabBoxes = await en.locator(".side-tabs button").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
  for (let i = 1; i < tabBoxes.length; i++) {
    const [a, b] = [tabBoxes[i - 1]!, tabBoxes[i]!];
    if (a.top === b.top && b.left < a.right - 1) throw new Error("the tabs beside an article run into each other");
  }

  // 3. dates follow the language
  await en.goto(`${h.baseUrl}/read/${id}`);
  await visible(en.getByText(/^Updated [A-Z][a-z]{2} \d{1,2}, \d{4}/));
  const zh = await h.newPage({ loggedIn: true });
  await zh.goto(`${h.baseUrl}/read/${id}`);
  await visible(zh.getByText(/^更新於 \d{4}年\d{1,2}月\d{1,2}日/));
  if (!(await chineseOn(zh)).length) throw new Error("the check finds no Chinese on a Chinese page");

  // 2. chosen on 設定 › 閱讀: English stays after a reload; 跟著瀏覽器 goes back
  await zh.goto(`${h.baseUrl}/settings/reading`);
  const menu = zh.getByRole("combobox", { name: "語言（Language）" });
  equal(await menu.inputValue(), "", "follows the browser at first");
  await Promise.all([zh.waitForEvent("load"), menu.selectOption("en")]);
  await visible(zh.getByRole("heading", { name: "Reading", level: 2 }));
  await zh.reload();
  await visible(zh.getByRole("navigation", { name: "Navigation" }).getByRole("link", { name: "Boards", exact: true }));
  equal(await zh.getByRole("combobox", { name: "Language" }).inputValue(), "en", "English is kept");
  await zh.goto(`${h.baseUrl}/read/${id}`);
  await visible(zh.getByText(/^Updated [A-Z][a-z]{2} \d{1,2}, \d{4}/));
  await zh.goto(`${h.baseUrl}/settings/reading`);
  await Promise.all([zh.waitForEvent("load"), zh.getByRole("combobox", { name: "Language" }).selectOption("")]);
  await visible(zh.getByRole("heading", { name: "閱讀", level: 2 }));
  await eventually(() => zh.evaluate(() => document.documentElement.lang), "zh-Hant", "back to the browser's language");

  // 4. English fits a phone
  const phone = await h.newPage({ loggedIn: true, device: "phone", locale: "en-US" });
  for (const path of ["/", "/spaces", "/inbox", "/books", "/cards", "/settings", "/settings/reading", "/settings/ai", "/settings/connections", `/read/${id}`]) {
    await phone.goto(`${h.baseUrl}${path}`);
    await phone.waitForLoadState("networkidle");
    await fitsWidth(phone, path);
    if (process.env.E2E_SHOTS) await phone.screenshot({ path: `${process.env.E2E_SHOTS}/i18n-phone${path.replace(/\W+/g, "-")}.png` });
  }
  await phone.goto(`${h.baseUrl}/spaces`);
  const tabs = phone.getByRole("navigation", { name: "Tab bar" });
  await visible(tabs.getByRole("link", { name: "Boards", exact: true }));
  // a long name widens its tab, so the bar itself would run past the screen
  const bar = await tabs.evaluate((nav) => ({ scroll: nav.scrollWidth, width: nav.clientWidth, right: nav.getBoundingClientRect().right }));
  if (bar.scroll > bar.width + 1 || bar.right > 376) throw new Error(`the tab bar does not fit: ${JSON.stringify(bar)}`);
  const overflowing = await tabs.locator("a").evaluateAll((links) =>
    links.filter((a) => a.scrollWidth > a.clientWidth + 1).map((a) => a.textContent));
  equal(overflowing.join(", "), "", "tab labels that do not fit");
}
