import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, visible } from "../assert";
import { createSpace, putElements, card } from "../fixtures";

/** an iPhone's notch (status bar) and home indicator, as a home-screen app sees them */
const INSETS = { top: 47, bottom: 34 };

async function emulateInsets(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride" as any, { insets: { top: INSETS.top, bottom: INSETS.bottom, left: 0, right: 0 } });
}

export async function run(h: Harness) {
  const P = await createSpace(h, "公開的白板");
  const H = await createSpace(h, "隱藏的白板");
  await putElements(h, H, [card("sticky", "秘密的便利貼", { x: 0, y: 0 })]);

  // 1 & 2. the page links a manifest that opens the site as a standalone app, with the iOS home-screen tags
  // and a viewport that reaches under the notch and the home indicator
  const owner = await h.newPage({ loggedIn: true, device: "phone" });
  await owner.goto(`${h.baseUrl}/books`);
  const head = await owner.evaluate(() => ({
    manifest: document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.getAttribute("href") ?? null,
    capable: document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-capable"]')?.content ?? null,
    viewport: document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content ?? "",
  }));
  if (!head.manifest?.startsWith("/assets/manifest-")) throw new Error(`manifest link: ${head.manifest}`);
  equal(head.capable, "yes", "apple-mobile-web-app-capable");
  equal(head.viewport.includes("viewport-fit=cover"), true, `viewport-fit=cover in ${head.viewport}`);

  // 1b. iOS's launch images (white, the logo in the middle), and the page's own launch screen goes once the app
  // has drawn, so opening from the home screen is never a blank white screen
  const launch = await owner.evaluate(() => [...document.querySelectorAll<HTMLLinkElement>('link[rel="apple-touch-startup-image"]')]
    .map((link) => ({ href: link.getAttribute("href") ?? "", media: link.media })));
  if (launch.length < 10) throw new Error(`launch images: ${launch.length}`);
  if (!launch.some((l) => l.media.includes("(device-width: 393px)") && l.media.includes("(-webkit-device-pixel-ratio: 3)"))) {
    throw new Error(`no launch image for an iPhone 15: ${launch.map((l) => l.media).join(", ")}`);
  }
  await owner.waitForFunction(() => !document.getElementById("splash"));
  await visible(owner.locator(".app-tabs"));

  // 3. a visitor (not logged in) gets the manifest and its icons, and it names nothing of the owner's
  const visitor = await h.newPage({ loggedIn: false });
  const res = await visitor.request.get(`${h.baseUrl}${head.manifest}`);
  equal(res.status(), 200, "manifest status");
  const text = await res.text();
  const manifest = JSON.parse(text);
  equal(manifest.display, "standalone", "manifest display");
  equal(manifest.start_url, "/", "manifest start_url");
  equal(manifest.name, "Think Space", "manifest name");
  equal(manifest.icons.map((i: { sizes: string }) => i.sizes), ["192x192", "512x512"], "manifest icon sizes");
  for (const icon of manifest.icons) {
    const got = await visitor.request.get(`${h.baseUrl}${icon.src}`);
    equal(got.status(), 200, `icon ${icon.src}`);
    equal(got.headers()["content-type"], "image/png", `icon ${icon.src} type`);
  }
  const firstLaunch = launch[0]!;
  const image = await visitor.request.get(`${h.baseUrl}${firstLaunch.href}`);
  equal(image.status(), 200, `launch image ${firstLaunch.href}`);
  equal(image.headers()["content-type"], "image/png", "launch image type");
  // a visitor's page loses the launch screen too (the landing asks nothing of the server but /api/auth/me)
  await visitor.goto(`${h.baseUrl}/`);
  await visitor.waitForFunction(() => !document.getElementById("splash"));
  for (const secret of [P, H, "隱藏的白板", "公開的白板", "秘密的便利貼"]) {
    equal(text.includes(secret), false, `manifest names ${secret}`);
  }

  // 4. under a notch and a home indicator, the phone's header stays below the status bar and the tab bar
  // above the home indicator, 問 AI beside it and 搜尋 in the header
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await emulateInsets(phone);
  await phone.goto(`${h.baseUrl}/books`);
  const tabs = phone.locator(".app-tabs");
  await visible(tabs);
  const viewport = phone.viewportSize()!;
  const bar = (await tabs.boundingBox())!;
  // a capsule floating above the home indicator (2026-12-12), 問 AI's button at its right on the same line
  if (bar.y + bar.height > viewport.height - INSETS.bottom + 1) {
    throw new Error(`the tab bar reaches under the home indicator: ${bar.y + bar.height} > ${viewport.height - INSETS.bottom}`);
  }
  const ask = (await phone.locator(".ask-fab").boundingBox())!;
  equal(Math.round(ask.y + ask.height / 2), Math.round(bar.y + bar.height / 2), "問 AI on the tab bar's line");
  equal(ask.x >= bar.x + bar.width, true, `問 AI right of the tab bar (${ask.x} < ${bar.x + bar.width})`);
  equal(ask.x + ask.width <= viewport.width, true, "問 AI on the screen");
  // the capsule fills the line up to 問 AI (2026-12-12): only the gap between them is left
  equal(Math.round(ask.x - (bar.x + bar.width)), 8, "the tab bar reaches 問 AI");
  // only the area open shows its name; the others are their icon, and keep their name for a screen reader
  equal(await tabs.locator("a[aria-current=page]").innerText(), "書庫", "書庫 shows its name");
  const docsBox = (await tabs.locator("a", { hasText: "文件" }).boundingBox())!;
  equal(docsBox.width < 70, true, `文件 is its icon (${docsBox.width})`);
  await visible(tabs.getByRole("link", { name: "文件" }));
  // 搜尋 is in the header, beside 設定, and opens the search box over the page
  await phone.locator(".site-header").getByRole("button", { name: "搜尋" }).click();
  await visible(phone.getByRole("dialog", { name: "搜尋" }));
  await phone.keyboard.press("Escape");
  // scrolling down shrinks it to the area open; scrolling up, or a tap on it, makes it whole again
  await phone.evaluate(() => { document.querySelector<HTMLElement>("main")!.style.minHeight = "4000px"; });
  for (let i = 0; i < 3; i++) { await phone.mouse.wheel(0, 300); await phone.waitForTimeout(50); }
  await visible(phone.locator(".app-tabs.small"));
  equal(await tabs.locator("a:visible").count(), 1, "only the area open when small");
  const smallBar = (await tabs.boundingBox())!;
  equal(smallBar.width < 60, true, `small is one icon wide (${smallBar.width})`);
  await tabs.locator("a[aria-current=page]").click();
  await eventually(() => tabs.locator("a:visible").count(), 5, "whole again after a tap");
  equal(new URL(phone.url()).pathname, "/books", "the tap stayed on the page");
  for (let i = 0; i < 3; i++) { await phone.mouse.wheel(0, 300); await phone.waitForTimeout(50); }
  await visible(phone.locator(".app-tabs.small"));
  await phone.mouse.wheel(0, -200);
  await eventually(() => phone.locator(".app-tabs.small").count(), 0, "whole again scrolling up");
  await phone.evaluate(() => window.scrollTo(0, 0));
  // an inbox card's buttons look 36 high, and still take a tap 44 high
  await h.think(["inbox", "add", "一篇等著讀的", "--text", "# 一篇等著讀的\n\n內容。", "--source", "RSS"]);
  await phone.goto(`${h.baseUrl}/inbox`);
  const skip = phone.locator(".inbox-item").first().getByRole("button", { name: "略過", exact: true });
  await visible(skip);
  const sb = (await skip.boundingBox())!;
  equal(Math.round(sb.height), 36, "a card's button looks 36 high");
  const hit = await phone.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.textContent ?? null, { x: sb.x + sb.width / 2, y: sb.y + sb.height + 3 });
  equal(hit, "略過", "a tap just under it still takes it");
  // the reading area keeps the whole height: its words go on behind the floating bar, and its end clears the bar
  const long = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "長文", body: "一段字。\n\n".repeat(120) + "最後一段" }) })).json()).id as string;
  await phone.goto(`${h.baseUrl}/read/${long}`);
  await visible(phone.locator(".reader-main").getByText("最後一段"));
  const page = (await phone.locator(".reader-page").boundingBox())!;
  equal(Math.round(page.y + page.height), viewport.height, "the reading area reaches the bottom edge");
  await phone.locator(".reader-main").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const last = (await phone.locator(".reader-main").getByText("最後一段").boundingBox())!;
  const barNow = (await tabs.boundingBox())!;
  equal(last.y + last.height <= barNow.y, true, `the end clears the tab bar (${last.y + last.height} > ${barNow.y})`);
  if (process.env.E2E_SHOTS) {
    await phone.locator(".reader-main").evaluate((el) => { el.scrollTop = el.scrollHeight / 2; });
    await phone.screenshot({ path: `${process.env.E2E_SHOTS}/reader-phone.png` });
  }
  const title = (await phone.locator(".site-header .header-home").boundingBox())!;
  if (title.y < INSETS.top) throw new Error(`the header's title is under the status bar: ${title.y}`);
}
