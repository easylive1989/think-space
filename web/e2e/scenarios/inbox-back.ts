import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "playwright-core";
import { equal, gone, visible } from "../assert";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/**
 * An article read in the inbox leads back to the list it was opened from (docs/adr/0109): one subscription, what was
 * sent in under a name, 全部; one opened by its address alone, to the whole inbox.
 */
export async function run(h: Harness) {
  const text = "A long enough paragraph about slow and fast thinking to be read as the article. ".repeat(4);
  const site = createServer((req, res) => {
    const base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    const feed = /^\/rss-(\w+)/.exec(req.url ?? "")?.[1];
    if (feed) {
      res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
      return res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>Blog ${feed}</title><link>${base}/${feed}</link>
        ${[1, 2].map((n) => `<item><title>${feed} post ${n}</title><link>${base}/${feed}/${n}</link><guid>${feed}${n}</guid></item>`).join("")}
      </channel></rss>`);
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<html><head><title>${req.url}</title></head><body><article><h1>${req.url}</h1><p>${text}</p></article></body></html>`);
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  const base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  try {
    for (const feed of ["one", "two"]) {
      equal((await h.api("/api/feeds", { method: "POST", body: JSON.stringify({ url: `${base}/rss-${feed}` }) })).status, 201, `subscribed to ${feed}`);
    }
    // a name that its address has to escape
    const name = "新聞/早報 A&B";
    for (const title of ["頭條", "副刊"]) {
      equal((await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title, body: `${title}的內文`, source: name }) })).status < 300, true, "sent in");
    }
    const page = await h.newPage({ loggedIn: true });
    const side = page.getByRole("navigation", { name: "訂閱" });
    const back = page.getByRole("link", { name: "回到收件匣" });
    const item = (title: string) => page.locator(".inbox-item", { hasText: title });
    const openTitle = async (title: string, on: Page = page) => {
      await on.locator(".inbox-item", { hasText: title }).locator(".inbox-title").click();
      await on.waitForURL(/\/inbox\/read\/[^/?]+$/);
      await visible(on.locator(".article-read"));
    };

    // 1. one subscription: ‹ 收件匣 goes back to it, its entries alone
    await page.goto(`${h.baseUrl}/inbox`);
    await side.getByRole("link", { name: /^Blog two/ }).click();
    await visible(page.getByRole("heading", { level: 1, name: "Blog two" }));
    const two = page.url();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/inbox-back-1-list.png` });
    await openTitle("two post 1");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/inbox-back-2-article.png` });
    await back.click();
    await page.waitForURL(two);
    await visible(item("two post 1"));
    equal(await side.locator('[aria-current="page"] .inbox-side-name').textContent(), "Blog two", "the subscription is picked");
    equal(await item("one post").count(), 0, "its entries alone");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/inbox-back-3-back.png` });

    // 2. also after a reload of the article, and after 略過
    await openTitle("two post 1");
    await page.reload();
    await visible(page.locator(".article-read"));
    await page.locator(".inbox-article-actions.top").getByRole("button", { name: "略過", exact: true }).click();
    await page.waitForURL(two);
    await visible(item("two post 2"));
    await gone(item("two post 1"));

    // 3. its 全部 stays 全部
    await page.getByRole("navigation", { name: "收件匣檢視" }).getByRole("link", { name: "全部" }).click();
    await page.waitForURL(`${two}?show=all`);
    await openTitle("two post 2");
    await back.click();
    await page.waitForURL(`${two}?show=all`);
    await visible(item("two post 1").getByText("已略過", { exact: true }));

    // 4. what was sent in under a name
    await page.goto(`${h.baseUrl}/inbox`);
    await side.getByRole("link", { name: new RegExp(`^${name}`) }).click();
    await visible(page.getByRole("heading", { level: 1, name }));
    const sent = page.url();
    await openTitle("頭條");
    await back.click();
    await page.waitForURL(sent);
    await visible(page.getByRole("heading", { level: 1, name }));
    await visible(item("副刊"));

    // 5. opened from the whole inbox, or by its address alone: the whole inbox
    await page.goto(`${h.baseUrl}/inbox`);
    await openTitle("頭條");
    const article = page.url();
    await back.click();
    await page.waitForURL(`${h.baseUrl}/inbox`);
    const fresh = await h.newPage({ loggedIn: true });
    await fresh.goto(article);
    await fresh.getByRole("link", { name: "回到收件匣" }).click();
    await fresh.waitForURL(`${h.baseUrl}/inbox`);

    // 6. a phone
    const phone = await h.newPage({ loggedIn: true, device: "phone" });
    await phone.goto(two);
    await openTitle("two post 2", phone);
    await phone.getByRole("link", { name: "回到收件匣" }).click();
    await phone.waitForURL(two);
    await visible(phone.getByRole("heading", { level: 1, name: "Blog two" }));
  } finally {
    await new Promise((r) => site.close(r));
  }
}
