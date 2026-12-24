import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import Database from "better-sqlite3";
import { equal, eventually, gone, visible } from "../assert";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;
const DAY = 86_400_000;

/**
 * 收件匣是唯一的待辦區 (docs/superpowers/specs/2026-11-24-inbox-articles-design.md): an RSS entry read in the inbox
 * (its full text fetched, nothing of 文件's around it), kept in a folder of 文件 (then searched, edited, mentioned), or
 * skipped; content sent in with the CLI under a name of its own; what is not kept leaves after thirty days, translated
 * or not; 文件 has no badge.
 */
export async function run(h: Harness) {
  const paragraphs = Array.from({ length: 6 }, (_, i) => `<p>Part ${i + 1}: a long enough paragraph about slow and fast thinking to be read as the article.</p>`).join("");
  const site = createServer((req, res) => {
    const at = (path: string) => `http://127.0.0.1:${(site.address() as AddressInfo).port}${path}`;
    if (req.url?.startsWith("/rss")) {
      res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
      return res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>Thinking Blog</title><link>${at("/")}</link>
        <item><title>Thinking, Fast</title><link>${at("/fast")}</link><guid>1</guid><description>A summary of fast thinking</description></item>
        <item><title>Thinking, Slow</title><link>${at("/slow")}</link><guid>2</guid><description>A summary of slow thinking</description></item>
        <item><title>Old News</title><link>${at("/old")}</link><guid>3</guid><description>Nobody kept this</description></item>
      </channel></rss>`);
    }
    const name = (req.url ?? "/").slice(1);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<html><head><title>${name} page</title></head><body><article><h1>Full text of ${name}</h1>${paragraphs}</article></body></html>`);
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  const base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  try {
    equal((await h.api("/api/feeds", { method: "POST", body: JSON.stringify({ url: `${base}/rss` }) })).status, 201, "subscribed");
    const folder = (await (await h.api("/api/folders", { method: "POST", body: JSON.stringify({ name: "讀書" }) })).json()).id as string;
    const docs = async () => ((await (await h.api("/api/articles")).json()) as { id: string; title: string; folderId?: string }[]);
    const searched = async (q: string) =>
      ((await (await h.api(`/api/search?q=${encodeURIComponent(q)}`)).json()).articles as { article: { id: string } }[]).map((a) => a.article.id);

    // 文件 is what the ribbon calls the reading area now, with no count beside it
    const page = await h.newPage({ loggedIn: true });
    await page.goto(`${h.baseUrl}/inbox`);
    const ribbon = page.getByRole("navigation", { name: "功能列" });
    await visible(ribbon.getByRole("link", { name: "文件", exact: true }));
    equal(await ribbon.locator('[data-area="read"] .ribbon-badge').count(), 0, "文件 has no badge");

    // 1. 閱讀 on an entry: its full text fetched, and it stays in the list, its card saying so; 閱讀 again reads it in
    // the inbox, with nothing of 文件's around it
    const fast = page.locator(".inbox-item", { hasText: "Thinking, Fast" });
    const listUrl = page.url();
    await fast.getByRole("button", { name: "閱讀", exact: true }).click();
    await visible(fast.getByRole("button", { name: "已抓全文" }));
    equal(page.url(), listUrl, "still in the list once its full text is fetched");
    if (SHOTS) await fast.screenshot({ path: `${SHOTS}/inbox-read-stays.png` });
    await fast.getByRole("button", { name: "閱讀", exact: true }).click();
    await page.waitForURL(/\/inbox\/read\/[^/?]+$/);
    const id = decodeURIComponent(page.url().split("/").pop()!);
    const read = page.locator(".article-read");
    await visible(read.getByText("Part 3:", { exact: false }));
    await visible(page.getByRole("note").getByText(/還剩 30 天/));
    for (const name of ["編輯", "更多動作"]) equal(await page.getByRole("button", { name, exact: true }).count(), 0, `no ${name}`);
    equal(await page.locator(".reader-side-wrap, .reader-tree, .space-panel").count(), 0, "no side column, tree nor whiteboard panel");
    equal(await page.getByRole("button", { name: "放到文件" }).count(), 2, "放到文件 at the top and the end");
    // it is read in the inbox: the side column of subscriptions stays beside it, one press from another subscription
    const subs = page.getByRole("navigation", { name: "訂閱" });
    await visible(subs.getByRole("link", { name: /^Thinking Blog/ }));
    equal(await subs.locator('[aria-current="page"]').count(), 0, "no subscription picked while an article is read");
    const [sideBox, readBox] = [await subs.boundingBox(), await read.boundingBox()];
    equal(sideBox!.x + sideBox!.width <= readBox!.x, true, "the side column is beside the article");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/inbox-article.png` });
    // it is not in 文件: not listed, not searched, not opened there (the owner is sent to the inbox)
    equal((await docs()).some((a) => a.id === id), false, "not in 文件");
    equal(await searched("slow and fast thinking"), [], "not searched");
    await page.goto(`${h.baseUrl}/read/${id}`);
    await page.waitForURL(`${h.baseUrl}/inbox/read/${id}`);
    // back in the list it still waits, its full text fetched
    await page.getByRole("link", { name: "回到收件匣" }).click();
    await visible(fast.getByRole("button", { name: "已抓全文" }));
    await visible(fast.getByRole("button", { name: "還剩 30 天" }));
    // what matters less is an icon (how long it has left a ring), its words on a click, hover or tap
    await fast.getByRole("button", { name: "還剩 30 天" }).click();
    await visible(fast.getByRole("tooltip").filter({ hasText: "還剩 30 天" }));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/inbox-status-icons.png` });
    await page.keyboard.press("Escape");
    {
      const phone = await h.newPage({ loggedIn: true, device: "phone" });
      await phone.goto(`${h.baseUrl}/inbox`);
      const card = phone.locator(".inbox-item", { hasText: "Thinking, Fast" });
      const ring = card.getByRole("button", { name: "還剩 30 天" });
      await visible(ring);
      await visible(card.getByRole("button", { name: "已抓全文" }));
      // the icons are on the line under the title, its right end, and nothing is wrapped: the buttons on one line
      const [meta, ringBox] = [await card.locator(".inbox-meta").boundingBox(), await ring.boundingBox()];
      equal(Math.abs((meta!.y + meta!.height / 2) - (ringBox!.y + ringBox!.height / 2)) < 2, true, "the ring on the line under the title");
      equal(Math.abs((meta!.x + meta!.width) - (ringBox!.x + ringBox!.width)) < 2, true, "at its right end");
      const boxes = await Promise.all(["閱讀", "略過"].map((name) => card.getByRole("button", { name, exact: true }).boundingBox()));
      equal(Math.abs(boxes[0]!.y - boxes[1]!.y) < 2, true, "閱讀 and 略過 on one line");
      await ring.tap();
      await visible(card.getByRole("tooltip").filter({ hasText: "還剩 30 天" }));
      if (SHOTS) await phone.screenshot({ path: `${SHOTS}/inbox-status-icons-phone.png` });
      await phone.close();
    }

    // 2. kept in 文件's 讀書: the same article (its id unchanged), now searched, edited, with its side column
    await page.goto(`${h.baseUrl}/inbox/read/${id}`);
    await page.getByRole("button", { name: "放到文件" }).first().click();
    await page.getByRole("menuitem", { name: "讀書" }).click();
    await page.waitForURL(`${h.baseUrl}/read/${id}`);
    await visible(page.getByRole("button", { name: "編輯" }));
    equal((await docs()).find((a) => a.id === id)?.folderId, folder, "in 讀書");
    equal(await searched("slow and fast thinking"), [id], "searched once kept");
    await page.goto(`${h.baseUrl}/inbox/read/${id}`);
    await page.waitForURL(`${h.baseUrl}/read/${id}`);
    // 未分類 heads the menu, the folder used last right after it
    await page.goto(`${h.baseUrl}/inbox`);
    await page.locator(".inbox-item", { hasText: "Thinking, Slow" }).getByRole("button", { name: /放到文件/ }).click();
    equal((await page.getByRole("menuitem").allTextContents()).slice(0, 2), ["未分類", "讀書"], "未分類 first, then the folder used last");
    await page.keyboard.press("Escape");

    // 3. content sent in with the CLI, under a name of its own; the same key replaces it
    const sent = await h.think(["inbox", "add", "11/24 日報", "--text", "# 頭條\n\n第一版", "--source", "每日新聞", "--key", "news:11-24"]);
    equal(sent.code, 0, `inbox add: ${sent.stderr}`);
    const again = await h.think(["inbox", "add", "11/24 日報", "--text", "# 頭條\n\n第二版", "--source", "每日新聞", "--key", "news:11-24"]);
    equal([again.json.replaced, again.json.article.id], [true, sent.json.article.id], "the same key replaces it");
    await page.reload();
    const side = page.getByRole("navigation", { name: "訂閱" });
    await side.getByRole("link", { name: /每日新聞/ }).click();
    await visible(page.locator(".inbox-item", { hasText: "11/24 日報" }));
    equal(await page.locator(".inbox-item").count(), 1, "one, not two");
    await page.locator(".inbox-item", { hasText: "11/24 日報" }).getByRole("link", { name: "11/24 日報" }).click();
    await visible(page.locator(".article-read").getByText("第二版"));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/inbox-sent.png` });

    // 4. skipped with its full text: 復原 brings it back as it was
    await page.goto(`${h.baseUrl}/inbox`);
    const slow = page.locator(".inbox-item", { hasText: "Thinking, Slow" });
    await slow.getByRole("button", { name: "閱讀", exact: true }).click();
    await visible(slow.getByRole("button", { name: "已抓全文" }));
    await slow.getByRole("button", { name: "閱讀", exact: true }).click();
    await page.waitForURL(/\/inbox\/read\//);
    const slowId = decodeURIComponent(page.url().split("/").pop()!);
    await page.goto(`${h.baseUrl}/inbox`);
    await slow.getByRole("button", { name: "略過", exact: true }).click();
    await gone(slow);
    await page.getByRole("button", { name: "復原" }).click();
    await visible(slow.getByRole("button", { name: "已抓全文" }));
    equal((await h.api(`/api/inbox/${slowId}`)).status, 200, "still there after 復原");

    // 5. thirty days on: what was not kept leaves for good, read or sent in, translated or not; what was kept stays;
    // one translated on its 29th day was given thirty more
    await page.goto(`${h.baseUrl}/inbox`);
    const old = page.locator(".inbox-item", { hasText: "Old News" });
    await old.getByRole("button", { name: "閱讀", exact: true }).click();
    await visible(old.getByRole("button", { name: "已抓全文" }));
    await old.getByRole("button", { name: "閱讀", exact: true }).click();
    await page.waitForURL(/\/inbox\/read\//);
    const oldId = decodeURIComponent(page.url().split("/").pop()!);
    {
      const db = new Database(join(h.dataDir, "e2e.db"));
      const ago = (days: number) => Date.now() - days * DAY;
      db.prepare("UPDATE articles SET inbox_since = ? WHERE id IN (?, ?)").run(ago(31), oldId, sent.json.article.id);
      db.prepare("UPDATE feed_items SET fetched_at = ? WHERE article_id = ?").run(ago(31), oldId);
      // translated on its 29th day: its thirty days started again then
      db.prepare("UPDATE articles SET inbox_since = ?, translated_at = ? WHERE id = ?").run(ago(1), ago(1), slowId);
      db.prepare("UPDATE feed_items SET fetched_at = ? WHERE article_id = ?").run(ago(1), slowId);
      db.close();
    }
    await h.api("/api/feeds/refresh", { method: "POST" });
    await eventually(async () => (await h.api(`/api/inbox/${oldId}`)).status, 404, "the old one is gone");
    equal((await h.api(`/api/inbox/${sent.json.article.id}`)).status, 404, "the old one sent in is gone");
    equal((await h.api(`/api/articles/${oldId}`)).status, 404, "and nowhere else");
    equal((await h.api(`/api/inbox/${slowId}`)).status, 200, "the one translated lately stays");
    equal((await docs()).some((a) => a.id === id), true, "the kept one stays in 文件");
    await page.goto(`${h.baseUrl}/inbox`);
    await visible(page.locator(".inbox-item", { hasText: "Thinking, Slow" }));
    equal(await page.locator(".inbox-item", { hasText: "Old News" }).count(), 0, "the old entry is not listed");

    // 6. a phone: the inbox's article has its own bar of actions instead of the tab bar
    const phone = await h.newPage({ loggedIn: true, device: "phone" });
    await phone.goto(`${h.baseUrl}/inbox/read/${slowId}`);
    await visible(phone.locator(".article-read").getByText("Part 3:", { exact: false }));
    const bar = phone.locator(".inbox-article-actions.top");
    equal(await bar.evaluate((el) => getComputedStyle(el).position), "fixed", "a bar of actions");
    equal(await phone.getByRole("navigation", { name: "分頁列" }).count(), 0, "no tab bar");
    equal(await phone.getByRole("navigation", { name: "訂閱" }).isVisible(), false, "no row of subscriptions over the article");
    const heights = await bar.getByRole("button").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    equal(heights.every((x) => x >= 44), true, `the bar's buttons are big enough to tap (${heights})`);
    equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no wider than the phone");
    // one row, nothing on two lines, 放到文件 the main one taking the rest, 問 AI above the bar (2026-12-09)
    const barLayout = () => phone.evaluate(() => {
      const bar = document.querySelector(".inbox-article-actions.top")!.getBoundingClientRect();
      const items = [...document.querySelectorAll(".inbox-article-actions.top > *")].map((el) => el.getBoundingClientRect());
      const words = [...document.querySelectorAll(".inbox-article-actions.top :is(.bar-tool span, .menu-button)")]
        .map((el) => el.getClientRects().length === 1 && el.getBoundingClientRect().height < 50 && (el as HTMLElement).scrollWidth <= (el as HTMLElement).clientWidth + 1);
      const keep = document.querySelector(".inbox-article-actions.top .keep-menu")!.getBoundingClientRect();
      const fab = document.querySelector(".ask-fab")?.getBoundingClientRect();
      return {
        oneRow: items.every((r) => Math.abs(r.top + r.height / 2 - (items[0]!.top + items[0]!.height / 2)) < 2),
        oneLine: words.every(Boolean), keepWidest: items.every((r) => r.width <= keep.width + 0.5), keepLast: keep.right >= Math.max(...items.map((r) => r.right)) - 0.5,
        clear: !fab || fab.bottom <= bar.top, inside: items.every((r) => r.left >= 0 && r.right <= innerWidth),
      };
    });
    await visible(phone.locator(".ask-fab"));
    equal(await bar.locator(".bar-tool").count() >= 1, true, "the quiet actions are icons over words");
    equal(await bar.getByRole("button", { name: "略過", exact: true }).count(), 1, "略過 is in the bar");
    for (const width of [390, 320]) {
      await phone.setViewportSize({ width, height: 700 });
      equal(await barLayout(), { oneRow: true, oneLine: true, keepWidest: true, keepLast: true, clear: true, inside: true }, `the bar at ${width}px`);
    }
    // 2026-12-15: each icon centred over its word, the icons on one line and the words on another; ↗ at the top bar's
    // right end whether or not a source's name is beside ‹ 收件匣; the top of the bar's ring not covered
    const aligned = () => phone.evaluate(() => {
      const tools = [...document.querySelectorAll(".inbox-article-actions.top .bar-tool")].map((el) => {
        const icon = el.querySelector("svg")!.getBoundingClientRect(), word = el.querySelector("span")!.getBoundingClientRect();
        return { icon, word, centred: Math.abs(icon.left + icon.width / 2 - (word.left + word.width / 2)) < 1 };
      });
      const top = document.querySelector(".inbox-article-top")!;
      const card = top.getBoundingClientRect(), link = top.querySelector(".inbox-original")!.getBoundingClientRect();
      const cover = getComputedStyle(top, "::before");
      return {
        centred: tools.every((x) => x.centred),
        iconsInRow: tools.every((x) => Math.abs(x.icon.top - tools[0]!.icon.top) < 1),
        wordsInRow: tools.every((x) => Math.abs(x.word.top - tools[0]!.word.top) < 1),
        linkAtEnd: card.right - link.right <= 16,
        ringShown: parseFloat(cover.top) + parseFloat(cover.height) < 0,
      };
    });
    await phone.setViewportSize({ width: 393, height: 852 });
    const allAligned = { centred: true, iconsInRow: true, wordsInRow: true, linkAtEnd: true, ringShown: true };
    equal(await aligned(), allAligned, "the bars, with the source's name");
    await phone.evaluate(() => document.querySelector(".inbox-article-from")?.remove());
    equal((await aligned()).linkAtEnd, true, "↗ at the end without the source's name");
    await phone.evaluate(() => scrollBy(0, 400));
    equal(await aligned(), allAligned, "the bars, scrolled");
    if (SHOTS) await phone.screenshot({ path: `${SHOTS}/inbox-article-phone.png` });

    // 7. kept, then deleted from 文件: 全部 still lists the entry, saying its article is gone (nothing to open);
    // the old ?show=saved is 全部 now
    const kept = () => page.locator(".inbox-item", { hasText: "Thinking, Fast" });
    await page.goto(`${h.baseUrl}/inbox?show=saved`);
    await visible(kept().getByText("已放到文件", { exact: true }));
    await visible(kept().getByRole("button", { name: "打開文章" }));
    equal((await h.api(`/api/articles/${id}`, { method: "DELETE" })).status, 204, "deleted");
    await page.reload();
    await visible(kept().getByText("文章已刪除", { exact: true }));
    equal(await kept().getByText("已放到文件", { exact: true }).count(), 0, "not said to be in 文件");
    equal(await kept().getByRole("button", { name: "打開文章" }).count(), 0, "nothing to open");

    // 8. 存網址的「全部」(2026-12-19): under 全部 the side column still has 存網址; there, what was sent in and skipped
    // (kept thirty days, 移回收件匣 brings it back) and what was put in 文件 (opens it)
    const sendIn = async (title: string) =>
      (await (await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title, body: `${title}的內文` }) })).json()).article.id as string;
    const skippedIn = await sendIn("存了不想讀");
    const keptIn = await sendIn("存了放進文件");
    await sendIn("存了還在等");
    equal((await h.api(`/api/inbox/${skippedIn}/skip`, { method: "POST" })).status, 204, "skipped");
    equal((await h.api(`/api/inbox/${keptIn}/keep`, { method: "POST", body: JSON.stringify({ folderId: null }) })).status, 200, "kept");
    await page.goto(`${h.baseUrl}/inbox?show=all`);
    const savedLink = page.getByRole("navigation", { name: "訂閱" }).getByRole("link", { name: /^存網址/ });
    await visible(savedLink);
    equal(await savedLink.getAttribute("href"), "/inbox/saved?show=all", "存網址 opens its 全部");
    // 全部 of the whole inbox lists them too
    await visible(page.locator(".inbox-item", { hasText: "存了不想讀" }).getByText("已略過", { exact: true }));
    await savedLink.click();
    await page.waitForURL(`${h.baseUrl}/inbox/saved?show=all`);
    await visible(page.getByRole("heading", { level: 1, name: "存網址" }));
    const savedViews = page.getByRole("navigation", { name: "收件匣檢視" });
    equal(await savedViews.locator('[aria-current="page"]').textContent(), "全部", "全部 picked");
    const skippedCard = page.locator(".inbox-item", { hasText: "存了不想讀" });
    const keptCard = page.locator(".inbox-item", { hasText: "存了放進文件" });
    await visible(skippedCard.getByText("已略過", { exact: true }));
    await visible(keptCard.getByText("已放到文件", { exact: true }));
    await visible(page.locator(".inbox-item", { hasText: "存了還在等" }).getByRole("button", { name: "略過", exact: true }));
    equal(await page.locator(".inbox-item", { hasText: "Thinking" }).count(), 0, "only what was sent in");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/inbox-saved-all.png` });
    await skippedCard.getByRole("button", { name: "移回收件匣" }).click();
    await visible(skippedCard.getByRole("button", { name: "還剩 30 天" }));
    await keptCard.getByRole("button", { name: "打開文章" }).click();
    await page.waitForURL(`${h.baseUrl}/read/${keptIn}`);
    // 待處理 of 存網址 has the one brought back
    await page.goto(`${h.baseUrl}/inbox/saved?show=all`);
    await page.getByRole("navigation", { name: "收件匣檢視" }).getByRole("link", { name: "待處理" }).click();
    await page.waitForURL(`${h.baseUrl}/inbox/saved`);
    await visible(page.locator(".inbox-item", { hasText: "存了不想讀" }).getByRole("button", { name: "略過", exact: true }));
    equal(await page.locator(".inbox-item", { hasText: "存了放進文件" }).count(), 0, "what was kept is not waiting");
  } finally {
    await new Promise((r) => site.close(r));
  }
}
