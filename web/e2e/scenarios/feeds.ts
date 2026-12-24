import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { equal, eventually, gone, visible } from "../assert";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/**
 * 管理訂閱: the list on the left, the chosen subscription on the right; a subscription is moved to another RSS
 * address there, which is read first (an unreadable one or one subscribed already is refused, nothing changed), and
 * the entries it had do not come in twice. On a phone the list and the chosen one are a screen each.
 * An entry's picture shows in the inbox (entryPictures).
 */
export async function run(h: Harness) {
  const rss = (title: string, items: [guid: string, title: string][]) => `<?xml version="1.0"?><rss version="2.0"><channel>
    <title>${title}</title><link>http://127.0.0.1/</link>
    ${items.map(([guid, t]) => `<item><title>${t}</title><link>http://127.0.0.1/${guid}</link><guid>${guid}</guid></item>`).join("")}
  </channel></rss>`;
  const site = createServer((req, res) => {
    const feed = (body: string) => { res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" }); res.end(body); };
    if (req.url === "/old.xml") return feed(rss("舊家部落格", [["e1", "搬家前的文章"]]));
    // the same blog at its new address: the entry it had, and one more
    if (req.url === "/new.xml") return feed(rss("新家部落格", [["e1", "搬家前的文章"], ["e2", "搬家後的新文章"]]));
    if (req.url === "/other.xml") return feed(rss("另一個部落格", [["o1", "別人的文章"]]));
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<html><head><title>沒有 feed</title></head><body><p>這裡沒有 RSS。</p></body></html>");
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  const at = (path: string) => `http://127.0.0.1:${(site.address() as AddressInfo).port}${path}`;
  try {
    for (const path of ["/old.xml", "/other.xml"]) {
      equal((await h.api("/api/feeds", { method: "POST", body: JSON.stringify({ url: at(path) }) })).status, 201, `subscribed to ${path}`);
    }
    const blogId = (await (await h.api("/api/feeds")).json() as { id: string; url: string }[]).find((f) => f.url === at("/old.xml"))!.id;
    const urlOf = async () => (await (await h.api("/api/feeds")).json() as { id: string; url: string }[]).find((f) => f.id === blogId)!.url;

    const owner = await h.newPage({ loggedIn: true });
    await owner.goto(`${h.baseUrl}/inbox`);
    await owner.getByRole("button", { name: "管理訂閱" }).click();
    const dialog = owner.getByRole("dialog", { name: "管理訂閱" });
    const list = dialog.getByRole("navigation", { name: "訂閱清單" });
    await list.getByRole("button", { name: /舊家部落格/ }).click();
    const detail = dialog.getByRole("form", { name: "訂閱 舊家部落格" });
    const address = detail.getByRole("textbox", { name: "RSS 網址" });
    equal(await address.inputValue(), at("/old.xml"), "the chosen one's address");
    if (SHOTS) { await owner.waitForTimeout(300); await owner.screenshot({ path: `${SHOTS}/feeds-dialog.png` }); }

    // 2. an address with no feed is refused, and nothing changes
    await address.fill(at("/nothing"));
    await detail.getByRole("button", { name: "儲存" }).click();
    await visible(dialog.getByRole("alert").getByText("這個網址找不到 RSS 或 Atom feed。"));
    equal(await urlOf(), at("/old.xml"), "an unreadable address is not taken");

    // 3. an address another subscription reads is refused too
    await address.fill(at("/other.xml"));
    await detail.getByRole("button", { name: "儲存" }).click();
    await visible(dialog.getByRole("alert").getByText("已經訂閱過這個網址了。"));
    equal(await urlOf(), at("/old.xml"), "a subscribed address is not taken");

    // 1. a readable address is taken; its name stays, the entry it had is there once, the new one comes in
    await address.fill(at("/new.xml"));
    await detail.getByRole("button", { name: "儲存" }).click();
    await visible(dialog.getByRole("status").getByText("已改成從新網址讀「舊家部落格」"));
    equal(await urlOf(), at("/new.xml"), "moved to the new address");
    equal(await address.inputValue(), at("/new.xml"), "the field shows the new address");
    await dialog.getByRole("button", { name: "立即更新全部" }).click();
    await visible(dialog.getByRole("status").getByText("更新完成", { exact: false }));
    await dialog.getByRole("button", { name: "關閉" }).click();
    await gone(dialog);
    await visible(owner.locator(".inbox-item", { hasText: "搬家後的新文章" }));
    equal(await owner.locator(".inbox-item", { hasText: "搬家前的文章" }).count(), 1, "the entry it had is there once");
    // and after a reload, the dialog still says the new address
    await owner.reload();
    await owner.getByRole("button", { name: "管理訂閱" }).click();
    await list.getByRole("button", { name: /舊家部落格/ }).click();
    equal(await detail.getByRole("textbox", { name: "RSS 網址" }).inputValue(), at("/new.xml"), "the new address after a reload");
    await owner.keyboard.press("Escape");
    await gone(dialog);

    // on a phone: the list first, the chosen one on a screen of its own, and back
    const phone = await h.newPage({ loggedIn: true, device: "phone" });
    await phone.goto(`${h.baseUrl}/inbox`);
    await phone.getByRole("button", { name: "訂閱清單", exact: true }).click();
    await phone.getByRole("navigation", { name: "訂閱" }).getByRole("button", { name: "管理訂閱" }).click();
    const pd = phone.getByRole("dialog", { name: "管理訂閱" });
    const plist = pd.getByRole("navigation", { name: "訂閱清單" });
    await visible(plist);
    await eventually(() => pd.locator("form.feeds-detail").count(), 1, "the chosen one is there");
    equal(await pd.locator("form.feeds-detail").isVisible(), false, "but hidden behind the list");
    if (SHOTS) { await phone.waitForTimeout(300); await phone.screenshot({ path: `${SHOTS}/feeds-dialog-phone-list.png` }); }
    await plist.getByRole("button", { name: /另一個部落格/ }).click();
    await visible(pd.getByRole("form", { name: "訂閱 另一個部落格" }));
    equal(await plist.isVisible(), false, "the list makes way");
    equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no wider than the phone");
    if (SHOTS) await phone.screenshot({ path: `${SHOTS}/feeds-dialog-phone.png` });
    await pd.getByRole("button", { name: "‹ 訂閱" }).click();
    await visible(plist);
    await eventually(() => pd.locator("form.feeds-detail").isVisible(), false, "back to the list");
  } finally {
    site.close();
  }
  await entryPictures(h);
}

const cover = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600" viewBox="0 0 1200 600">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3b82f6"/><stop offset="1" stop-color="#14b8a6"/></linearGradient></defs>
  <rect width="1200" height="600" fill="url(#g)"/><text x="80" y="330" font-size="80" fill="#fff" font-family="sans-serif">Cover</text></svg>`;

/** an RSS entry's picture shows in the inbox, from where the feed keeps it; one that does not load is left out */
async function entryPictures(h: Harness) {
  const asked: { url: string; referer?: string }[] = [];
  const site = createServer((req, res) => {
    const at = (path: string) => `http://127.0.0.1:${(site.address() as AddressInfo).port}${path}`;
    asked.push({ url: req.url ?? "", ...(req.headers.referer ? { referer: req.headers.referer } : {}) });
    if (req.url === "/rss") {
      res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
      return res.end(`<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel>
        <title>有圖的部落格</title><link>${at("/")}</link>
        <item><title>有封面的文章</title><link>${at("/1")}</link><guid>p1</guid><pubDate>${new Date().toUTCString()}</pubDate>
          <media:thumbnail url="${at("/cover.svg")}"/><description>封面從 media:thumbnail 來。</description></item>
        <item><title>內文裡有圖的文章</title><link>${at("/2")}</link><guid>p2</guid><pubDate>${new Date(Date.now() - 60_000).toUTCString()}</pubDate>
          <description><![CDATA[<p>第一張圖從內文來。</p><img src="/cover.svg?b">]]></description></item>
        <item><title>圖壞掉的文章</title><link>${at("/3")}</link><guid>p3</guid><pubDate>${new Date(Date.now() - 120_000).toUTCString()}</pubDate>
          <media:thumbnail url="${at("/missing.jpg")}"/><description>圖載不到就不顯示。</description></item>
        <item><title>沒有圖的文章</title><link>${at("/4")}</link><guid>p4</guid><pubDate>${new Date(Date.now() - 180_000).toUTCString()}</pubDate>
          <description>只有文字。</description></item>
      </channel></rss>`);
    }
    if (req.url?.startsWith("/cover.svg")) {
      res.writeHead(200, { "content-type": "image/svg+xml" });
      return res.end(cover);
    }
    res.writeHead(404);
    res.end();
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  const feedUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/rss`;
  try {
    equal((await h.api("/api/feeds", { method: "POST", body: JSON.stringify({ url: feedUrl }) })).status, 201, "subscribed");
    const owner = await h.newPage({ loggedIn: true });
    await owner.goto(`${h.baseUrl}/inbox`);
    const image = (title: string) => owner.locator(".inbox-item", { hasText: title }).locator("img.inbox-image");
    await visible(image("有封面的文章"));
    await visible(image("內文裡有圖的文章"));
    await eventually(() => image("有封面的文章").evaluate((i: HTMLImageElement) => i.naturalWidth > 0), true, "the cover loaded");
    await eventually(() => image("圖壞掉的文章").count(), 0, "a picture that does not load is left out");
    equal(await image("沒有圖的文章").count(), 0, "no picture, no image");
    equal(asked.filter((a) => a.url.startsWith("/cover.svg")).some((a) => a.referer), false, "the feed's site is not told where it is shown");
    if (SHOTS) await owner.screenshot({ path: `${SHOTS}/inbox-images.png` });
    const phone = await h.newPage({ loggedIn: true, device: "phone" });
    await phone.goto(`${h.baseUrl}/inbox`);
    await visible(phone.locator("img.inbox-image").first());
    if (SHOTS) await phone.screenshot({ path: `${SHOTS}/inbox-images-phone.png` });
  } finally {
    site.close();
  }
}
