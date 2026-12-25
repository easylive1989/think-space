import type { Locator, Page, Route } from "playwright-core";
import type { Harness } from "../harness";
import { equal, eventually, visible } from "../assert";
import { createSpace, putElements, embed } from "../fixtures";

const SHOTS = process.env.E2E_SHOTS;
const OUTSIDE = /^https?:\/\/example\.com\//;
const outside = (r: Route) => r.fulfill({ contentType: "text/html", body: "<p>外面</p>" });

/** the addresses the page hands to Safari: Chromium knows no such scheme, so it asks for them and stays where it is */
function handedToSafari(page: Page): string[] {
  const sent: string[] = [];
  page.on("request", (r) => { if (r.url().startsWith("x-safari-")) sent.push(r.url()); });
  return sent;
}

/** 從 iPhone 主畫面打開 (2026-12-25): another site's link opens in Safari, and the app stays where it was */
export async function run(h: Harness) {
  const create = async (body: object) => (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify(body) })).json()).id as string;
  const other = await create({ title: "另一篇", body: "站內的文章" });
  const article = await create({ title: "有連結的文章", body: `看[外面的文章](https://example.com/post)，或[另一篇](/read/${other})，或[舊網站](http://example.com/old)。` });
  const html = await create({ title: "日報", body: '<p><a href="https://example.com/news">新聞</a></p>', format: "html" });
  const board = await createSpace(h, "有連結的白板");
  await putElements(h, board, [embed("https://example.com/card", "外面的網頁", { x: 0, y: 0 })]);

  /** the page `path` in a home-screen app of its own: Chromium's question about an address it cannot open would cover the next click */
  const openApp = async (path: string) => {
    const app = await h.newPage({ loggedIn: true, device: "phone" });
    // nothing leaves this machine, whatever a link does
    await app.context().route(OUTSIDE, outside);
    await app.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { value: true });
      Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148" });
    });
    const sent = handedToSafari(app);
    const windows: Page[] = [];
    app.context().on("page", (p) => windows.push(p));
    await app.goto(`${h.baseUrl}${path}`);
    return { app, sent, windows };
  };
  /** clicking `link` hands Safari `address`, opens nothing in the app and leaves it where it is */
  const goesToSafari = async ({ app, sent, windows }: Awaited<ReturnType<typeof openApp>>, link: Locator, address: string) => {
    const before = app.url();
    await link.click();
    await eventually(async () => sent, [`x-safari-${address}`], "handed to Safari");
    equal(app.url(), before, "the app stays where it was");
    equal(windows.length, 0, "no window of the app's own");
  };

  // 1. a link in an article
  const reading = await openApp(`/read/${article}`);
  await visible(reading.app.getByRole("link", { name: "外面的文章" }));
  if (SHOTS) await reading.app.screenshot({ path: `${SHOTS}/home-screen-article.png` });
  await goesToSafari(reading, reading.app.getByRole("link", { name: "外面的文章" }), "https://example.com/post");

  // 2. an http link, which Safari's scheme cannot take: a window over the app
  const old = await openApp(`/read/${article}`);
  await old.app.getByRole("link", { name: "舊網站" }).click();
  await eventually(async () => old.windows.length, 1, "a window for the http link");
  equal(new URL(old.app.url()).pathname, `/read/${article}`, "the article stays under it");
  equal(old.sent, [], "an http link is not handed to Safari");

  // 3. the site's own link still opens in the app
  const inside = await openApp(`/read/${article}`);
  await inside.app.getByRole("link", { name: "另一篇" }).click();
  await eventually(async () => new URL(inside.app.url()).pathname, `/read/${other}`, "a link of the site's own");
  equal([inside.sent.length, inside.windows.length], [0, 0], "nothing leaves the app");

  // 4. an HTML article's page, in its frame
  const page = await openApp(`/read/${html}`);
  await goesToSafari(page, page.app.frameLocator(".article-html iframe").getByRole("link", { name: "新聞" }), "https://example.com/news");

  // 5. a web page's card on a board, whose link asks for a tab of its own
  const canvas = await openApp(`/s/${board}`);
  await goesToSafari(canvas, canvas.app.locator(".embed-open"), "https://example.com/card");

  // 6. an ordinary browser is as before: the link opens where it is
  const tab = await h.newPage({ loggedIn: true });
  await tab.context().route(OUTSIDE, outside);
  const fromTab = handedToSafari(tab);
  await tab.goto(`${h.baseUrl}/read/${article}`);
  await tab.getByRole("link", { name: "外面的文章" }).click();
  await tab.waitForURL("https://example.com/post");
  equal(fromTab.length, 0, "nothing handed to Safari");
}
