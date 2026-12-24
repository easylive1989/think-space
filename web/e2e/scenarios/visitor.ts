import type { Page } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, visible } from "../assert";
import { card, createSpace, putElements } from "../fixtures";

const PHONE = { width: 375, height: 812 };
const box = async (page: Page, sel: string, text: string) => (await page.locator(sel, { hasText: text }).first().boundingBox())!;
/** the 認知偏誤 note; the long card mentions it, so its text holds the note's label too */
const BIAS = '.card.sticky:not(:has-text("第一章"))';
/** waits until the canvas has stopped moving: the note's box read twice the same, 200ms apart */
async function settled(page: Page) {
  let last = "";
  await eventually(async () => {
    const now = JSON.stringify(await box(page, BIAS, "認知偏誤"));
    const same = now === last;
    last = now;
    return same;
  }, true, "the canvas came to rest");
}
const inside = (b: { x: number; y: number; width: number; height: number }) =>
  b.x >= 0 && b.y >= 0 && b.x + b.width <= PHONE.width && b.y + b.height <= PHONE.height;

/**
 * the owner's phone, a tab left open across a deploy, and the two pages anyone may read (the privacy policy and the
 * open source licenses); what a visitor sees of the owner's pages is in the privacy scenario
 */
export async function run(h: Harness) {
  const P = await createSpace(h, "我的書");
  const bias = card("sticky", "認知偏誤", { x: 0, y: 0 });
  const long = card("sticky", `第一章\n${"這是一段很長的摘錄，".repeat(70)}\n回到 [[${bias.id}|認知偏誤]]`, { x: 260, y: 0 });
  long.data = { ...long.data, width: 400, height: 500 };
  await putElements(h, P, [bias, long]);

  const phone = await h.newPage({ device: "phone", loggedIn: true });
  await phone.goto(`${h.baseUrl}/s/${P}`);
  await visible(phone.locator(".card", { hasText: "認知偏誤" }));

  // 2. a phone opens the space zoomed out to show everything
  await eventually(async () => [inside(await box(phone, BIAS, "認知偏誤")), inside(await box(phone, ".card", "第一章"))], [true, true],
    "sticky and long card fully visible on a phone");
  await settled(phone);

  await phone.context().close();

  // 6. a tab left open across a deploy: the canvas chunk it asks for is gone, so it reloads once
  {
    const stale = await h.newPage({ loggedIn: true });
    await stale.goto(`${h.baseUrl}/spaces`);
    await visible(stale.getByRole("link", { name: "我的書", exact: true }));
    // the chunk is gone until the page reloads (both Vite's modulepreload and the import itself get 404)
    let loads = 0;
    stale.on("load", () => loads++);
    await stale.route("**/assets/CanvasPage-*.js", (route) => (loads === 0 ? route.fulfill({ status: 404, body: "" }) : route.continue()));
    await stale.getByRole("link", { name: "我的書", exact: true }).click();
    await visible(stale.locator(".card", { hasText: "認知偏誤" }));
    // the card can show before the reloaded page's load event (fonts and images still coming)
    await stale.waitForLoadState("load");
    equal(loads, 1, "reloads after a missing chunk");

    // still missing after the reload (offline, say): a way to try again instead of a blank page
    const offline = await h.newPage({ loggedIn: true });
    await offline.goto(`${h.baseUrl}/spaces`);
    await visible(offline.getByRole("link", { name: "我的書", exact: true }));
    await offline.route("**/assets/CanvasPage-*.js", (route) => route.fulfill({ status: 404, body: "" }));
    await offline.getByRole("link", { name: "我的書", exact: true }).click();
    await visible(offline.getByRole("button", { name: "重新載入" }));
    await visible(offline.getByText("載入失敗，請檢查網路後重新載入"));
  }

  // 7. the privacy policy (Google's consent screen and the login page link to it): a page of its
  // own, the same for anyone, asking the server nothing but who is looking
  {
    const visitor = await h.newPage();
    const asked: string[] = [];
    visitor.on("request", (r) => {
      const { pathname } = new URL(r.url());
      if (pathname.startsWith("/api/")) asked.push(pathname);
    });
    await visitor.goto(`${h.baseUrl}/`);
    equal(await visitor.getByRole("link", { name: "隱私權政策" }).getAttribute("href"), "/privacy", "the home page's link");
    await visitor.goto(`${h.baseUrl}/login`);
    await visitor.getByRole("link", { name: "隱私權政策" }).click();
    await visible(visitor.getByRole("heading", { name: "Think Space 隱私權政策" }));
    equal(new URL(visitor.url()).pathname, "/privacy", "the login page's link");
    asked.length = 0;
    await visitor.reload();
    await visible(visitor.getByRole("heading", { name: "Think Space 隱私權政策" }));
    await visible(visitor.getByText("openid、email、profile", { exact: false }));
    await visitor.waitForLoadState("networkidle");
    equal([...new Set(asked)], ["/api/auth/me"], "the privacy page asks only who is looking");
    const owner = await h.newPage({ loggedIn: true });
    // the page shows before the server says who is looking: count the ribbon only once the owner is known
    const known = owner.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/me");
    await owner.goto(`${h.baseUrl}/privacy`);
    await known;
    await visible(owner.getByRole("heading", { name: "Think Space 隱私權政策" }));
    await owner.waitForTimeout(300);
    equal(await owner.locator(".app-ribbon, .app-tabs").count(), 0, "the owner's privacy page has no ribbon");
    // and it is the owner: the brand leads home, where the ribbon is
    await owner.locator(".privacy-page .brand").click();
    await visible(owner.locator(".app-ribbon"));
  }

  // 8. the open source licenses (the packages and fonts the site is built from, whose licenses ask for their notice):
  // a page of its own like the privacy policy, which links to it; its long list is downloaded there alone
  {
    const visitor = await h.newPage();
    const asked: string[] = [];
    const scripts: string[] = [];
    visitor.on("request", (r) => {
      const { pathname } = new URL(r.url());
      if (pathname.startsWith("/api/")) asked.push(pathname);
      if (/licenses/i.test(pathname)) scripts.push(pathname);
    });
    // the home page does not download the list
    await visitor.goto(`${h.baseUrl}/`);
    await visible(visitor.getByRole("link", { name: "隱私權政策" }));
    await visitor.waitForLoadState("networkidle");
    equal(scripts, [], "the licenses are not downloaded on the home page");
    // the privacy policy leads to it
    await visitor.goto(`${h.baseUrl}/privacy`);
    await visitor.getByRole("link", { name: "開放原始碼授權" }).click();
    await visible(visitor.getByRole("heading", { name: "開放原始碼授權" }));
    equal(new URL(visitor.url()).pathname, "/licenses", "the privacy policy's link");
    equal(scripts.length > 0, true, "the licenses come as a chunk of their own");
    asked.length = 0;
    await visitor.reload();
    await visible(visitor.getByRole("heading", { name: "開放原始碼授權" }));
    // Excalidraw, by its version, with its MIT notice
    const excalidraw = visitor.locator(".license-list details", { has: visitor.getByText("@excalidraw/excalidraw", { exact: true }) });
    await visible(excalidraw.getByText("0.18.1 · MIT"));
    await excalidraw.locator("summary").click();
    await visible(excalidraw.getByText("Copyright (c) 2020 Excalidraw", { exact: false }));
    await visible(excalidraw.getByText("Permission is hereby granted", { exact: false }));
    // the canvas's nine fonts, each with its license
    const fonts = visitor.getByRole("list", { name: "字型" });
    equal(await fonts.locator("li").count(), 9, "fonts listed");
    for (const font of ["Excalifont：SIL Open Font License 1.1", "Virgil：SIL Open Font License 1.1", "Xiaolai：SIL Open Font License 1.1", "Comic Shanns：MIT"]) {
      await visible(fonts.getByText(font, { exact: false }));
    }
    await visitor.waitForLoadState("networkidle");
    equal([...new Set(asked)], ["/api/auth/me"], "the licenses page asks only who is looking");

    // the owner's is the same page, without the ribbon; the settings page links to it
    const owner = await h.newPage({ loggedIn: true });
    await owner.goto(`${h.baseUrl}/settings`);
    await owner.getByRole("link", { name: "開放原始碼授權" }).click();
    await visible(owner.getByRole("heading", { name: "開放原始碼授權" }));
    equal(new URL(owner.url()).pathname, "/licenses", "the settings page's link");
    await owner.waitForTimeout(300);
    equal(await owner.locator(".app-ribbon, .app-tabs").count(), 0, "the owner's licenses page has no ribbon");
    await owner.locator(".licenses-page .brand").click();
    await visible(owner.locator(".app-ribbon"));
  }
}
