import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { equal, eventually, visible } from "../assert";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;

/** a 1×1 red PNG: a picture from elsewhere, as a page's would be */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");

/**
 * An HTML article (2026-11-18: how the day's news comes now): posted as HTML, shown as the page it is in a frame
 * that runs nothing, its links opening in a new tab; only read (no 編輯, 公開, highlights), searched by its words,
 * moved and deleted like any article, and replaced by posting it again.
 */
export async function run(h: Harness) {
  // a site of its own: the page's picture and the story it links to, and a count of anything a script would fetch
  const hits: string[] = [];
  const site = createServer((req, res) => {
    hits.push(req.url ?? "");
    if (req.url === "/pic.png") {
      res.writeHead(200, { "content-type": "image/png", "content-length": String(PNG.length) });
      return res.end(PNG);
    }
    if (req.url === "/story") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end("<html><body><h1>原文</h1></body></html>");
    }
    res.writeHead(404);
    res.end();
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  const origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  try {
    await scenario(h, origin, hits);
  } finally {
    site.close();
  }
}

const frameOf = (page: Page) => page.frameLocator(".article-html iframe");

async function scenario(h: Harness, origin: string, hits: string[]) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const news = (await json("/api/folders", { method: "POST", body: JSON.stringify({ name: "新聞" }) })).id as string;
  const page = `<!doctype html><html><head><title>2026-11-18 日報</title>
    <style>h1 { color: rgb(138, 28, 28); font-size: 48px; } .lead { padding: 12px; background: rgb(251, 249, 244); }</style></head>
    <body><header><h1>日報</h1></header>
    <article class="lead"><h2><a href="${origin}/story">台積電十月營收創新高</a></h2><p>受 AI 伺服器需求帶動，營收年增三成八。</p>
    <img src="${origin}/pic.png" alt="配圖" width="320" height="180"></article>
    <script>window.top.__ran = "script"; fetch("${origin}/evil-script");</script>
    <img src="${origin}/nope.png" onerror="window.top.__ran = 'onerror'; fetch('${origin}/evil-onerror')">
    <p onclick="window.top.__ran = 'click'">點我</p>
    <a href="javascript:window.top.__ran='link'">壞連結</a>
    <iframe src="${origin}/evil-frame"></iframe>
    <form action="${origin}/evil-form"><button>送出</button></form>
    ${"<p>長長的一段新聞內文，讓整頁比畫面還高，看看閱讀區是不是整頁一起捲。</p>".repeat(40)}
    <p>最後一段</p></body></html>`;

  // 1. posted as HTML (the API, as the news script's CLI does): cleaned, named by its <title>
  const res = await h.api("/api/articles", { method: "POST", body: JSON.stringify({ format: "html", body: page }) });
  equal(res.status, 201, "an HTML article is made");
  const made = await res.json();
  equal([made.title, made.format, made.folderId], ["2026-11-18 日報", "html", undefined], "named by its <title>, in 未分類");
  for (const bad of ["<script", "onerror", "onclick", "javascript:", "<iframe", "<form", "evil-"]) {
    equal(made.body.includes(bad), false, `${bad} is gone from what was kept`);
  }

  const owner = await h.newPage({ loggedIn: true });
  let dialogs = 0;
  const onDialog = (d: { dismiss(): Promise<void> }) => { dialogs++; void d.dismiss().catch(() => {}); };
  owner.on("dialog", onDialog);
  await owner.goto(`${h.baseUrl}/read/${made.id}`);
  const frame = frameOf(owner);

  // 2. shown as its page: its own style sheet, its picture from elsewhere
  await visible(frame.getByRole("heading", { name: "日報", level: 1 }));
  equal(await frame.getByRole("heading", { name: "日報", level: 1 }).evaluate((el) => getComputedStyle(el).color), "rgb(138, 28, 28)", "its <style> applies");
  await eventually(() => frame.getByRole("img", { name: "配圖" }).evaluate((el) => (el as HTMLImageElement).naturalWidth), 1, "its picture loads");
  // the site's styles do not reach into it (the site's h1 is a serif heading of its own size)
  equal(await frame.getByRole("heading", { name: "日報", level: 1 }).evaluate((el) => getComputedStyle(el).fontSize), "48px", "the site's styles stay out");
  // as tall as the page: the reading area scrolls it whole, with no scroll bar of its own
  await eventually(() => owner.locator(".article-html iframe").evaluate((el) => {
    const f = el as HTMLIFrameElement;
    return f.clientHeight >= f.contentDocument!.documentElement.scrollHeight - 1 && f.clientHeight > window.innerHeight;
  }), true, "the frame is as tall as its page");
  await frame.getByText("最後一段").scrollIntoViewIfNeeded();
  await visible(frame.getByText("最後一段"));
  if (SHOTS) await owner.screenshot({ path: `${SHOTS}/article-html-desktop.png` });

  // 3. nothing in it runs: not what was posted, and not a script put in the frame afterwards (the sandbox)
  await frame.getByText("點我").click();
  await owner.waitForTimeout(500);
  equal(await owner.evaluate(() => (window as { __ran?: string }).__ran ?? null), null, "nothing posted ran");
  await owner.locator(".article-html iframe").evaluate((el) => {
    (el as HTMLIFrameElement).srcdoc = '<p>換上的</p><script>window.top.__ran = "sandbox"</script><img src="x" onerror="window.top.__ran = \'sandbox-onerror\'">';
  });
  await visible(frame.getByText("換上的"));
  await owner.waitForTimeout(500);
  equal(await owner.evaluate(() => (window as { __ran?: string }).__ran ?? null), null, "the frame runs no script");
  // two locks: the frame may not run scripts at all, and the site's CSP (which a srcdoc frame takes on) refuses inline ones
  equal((await owner.locator(".article-html iframe").getAttribute("sandbox"))?.split(" ").includes("allow-scripts"), false, "the sandbox allows no scripts");
  equal(hits.filter((u) => u.startsWith("/evil")), [], "nothing reached out");
  equal(dialogs, 0, "no dialog opened");

  // 4. its links open in a new tab
  await owner.reload();
  await visible(frame.getByRole("link", { name: "台積電十月營收創新高" }));
  const [story] = await Promise.all([
    owner.context().waitForEvent("page"),
    frame.getByRole("link", { name: "台積電十月營收創新高" }).click(),
  ]);
  await story.waitForLoadState();
  equal(story.url(), `${origin}/story`, "the link opened in a new tab");
  await story.close();
  equal(new URL(owner.url()).pathname, `/read/${made.id}`, "the article stays open");

  // 5. only read: no 編輯, no highlight menu; moved, deleted like any other (deleting from ⋯ is in trash)
  equal(await owner.getByRole("button", { name: "編輯", exact: true }).count(), 0, "no 編輯");
  await frame.getByText("最後一段").selectText();
  await owner.waitForTimeout(400);
  equal(await owner.getByRole("toolbar", { name: "畫線" }).count(), 0, "no highlight menu over its words");
  await owner.getByRole("button", { name: "更多動作" }).click();
  equal(await owner.getByRole("menuitem").allInnerTexts(), ["改標題…", "移到資料夾…", "插入白板…", "複製連結", "刪除"], "its ⋯");
  await owner.getByRole("menuitem", { name: "移到資料夾…" }).click();
  const move = owner.getByRole("dialog", { name: "移到資料夾" });
  await move.getByRole("option", { name: "新聞", exact: true }).first().click();
  await eventually(async () => (await json(`/api/articles/${made.id}`)).folderId, news, "moved into 新聞");
  await visible(owner.locator(".article-path", { hasText: "新聞" }));
  equal((await json(`/api/articles/${made.id}`)).version, 1, "moving is not an edit");

  // 6. found by the words it shows, not by its markup
  const search = async (q: string) => {
    await owner.goto(`${h.baseUrl}/search?q=${encodeURIComponent(q)}`);
    // the search is over once it shows what it found, or says it found nothing (before that the page shows neither)
    await visible(owner.locator(".hit").or(owner.locator(".search-status").filter({ hasNotText: "搜尋中" })));
    return owner.locator(".hit", { hasText: "2026-11-18 日報" }).count();
  };
  await eventually(() => search("伺服器需求"), 1, "searched by its words");
  for (const q of ["rgb", "onclick", "lead"]) equal(await search(q), 0, `not by its markup (${q})`);

  // 7. replaced by posting it again (the CLI, with the version read): the page shows the new one
  const dir = mkdtempSync(join(tmpdir(), "think-html-"));
  const next = join(dir, "next.html");
  writeFileSync(next, "<h1>更新後的日報</h1><p>第二版</p>");
  const updated = await h.think(["article", "update", made.id, "--base", "1", "--file", next]);
  equal(updated.code, 0, `think article update: ${updated.stderr}`);
  await owner.goto(`${h.baseUrl}/read/${made.id}`);
  await visible(frameOf(owner).getByRole("heading", { name: "更新後的日報" }));
  equal(await frameOf(owner).getByText("台積電十月營收創新高").count(), 0, "the old page is gone");

  // 8. on a phone: readable, no sideways scrolling
  await h.api(`/api/articles/${made.id}`, { method: "PATCH", body: JSON.stringify({ base: 2, body: page }) });
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/read/${made.id}`);
  await visible(frameOf(phone).getByRole("heading", { name: "日報", level: 1 }));
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scrolling");
  // (a phone has 編輯 under ⋯: not there either)
  await phone.getByRole("button", { name: "更多動作" }).click();
  equal(await phone.getByRole("menuitem").allInnerTexts(), ["改標題…", "移到資料夾…", "插入白板…", "複製連結", "刪除"], "its ⋯ on a phone");
  if (SHOTS) await phone.screenshot({ path: `${SHOTS}/article-html-phone.png` });
  await phone.close();

  // 9. in the inbox, a page that fits itself to the window (vh, 100%): one scroll bar, the reader's. Its frame is as
  // tall as the page, so a height taken from the frame would grow with every measure and never settle
  const paragraphs = "<p>長長的一段日報內文，讓整頁比畫面還高，捲動時只有外面的閱讀區在捲。</p>".repeat(60);
  const pages: [string, string][] = [
    ["貼齊視窗的日報", `<style>body { min-height: 100vh; padding: 20px; background: rgb(251, 249, 244); }</style><main style="min-height: 100vh">${paragraphs}</main>`],
    ["自己捲的日報", `<style>html, body { height: 100%; overflow-x: hidden; }</style><main>${paragraphs}</main>`],
    ["太寬的日報", `<div style="width: 2000px">很寬的表格</div>${paragraphs}`],
  ];
  // with scroll bars that take room, as a mouse on a Mac has
  const reader = await h.newPage({ loggedIn: true, scrollBars: true });
  for (const [title, body] of pages) {
    const sent = (await json("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title, format: "html", body: `${body}<p>到底了</p>`, source: "社團日報" }) })).article;
    await reader.goto(`${h.baseUrl}/inbox/read/${sent.id}`);
    await visible(frameOf(reader).getByText("到底了"));
    const iframe = reader.locator(".article-html iframe");
    const tall = () => iframe.evaluate((el) => el.clientHeight);
    await eventually(async () => (await tall()) > 900, true, `${title}: the frame is as tall as its page`);
    await reader.waitForTimeout(300);
    const settled = await tall();
    await reader.waitForTimeout(500);
    equal(await tall(), settled, `${title}: its height settles`);
    // the wheel over the page moves the reading area by all of it, and nothing in the frame
    const box = (await reader.locator(".reader-main").boundingBox())!;
    await reader.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 5; i++) await reader.mouse.wheel(0, 100);
    await eventually(() => reader.locator(".reader-main").evaluate((el) => Math.round(el.scrollTop)), 500, `${title}: the reading area scrolls`);
    for (let i = 0; i < 5; i++) await reader.mouse.wheel(0, 3000);
    await reader.waitForTimeout(300);
    equal(await iframe.evaluate((el) => {
      const d = (el as HTMLIFrameElement).contentDocument!;
      return [d.documentElement.scrollTop, d.body.scrollTop];
    }), [0, 0], `${title}: nothing scrolls inside the frame`);
    equal(await iframe.evaluate((el) => {
      const f = el as HTMLIFrameElement;
      const last = [...f.contentDocument!.querySelectorAll("p")].at(-1)!.getBoundingClientRect();
      return last.bottom <= f.contentDocument!.documentElement.clientHeight;
    }), true, `${title}: its last line is not cut off`);
    if (SHOTS) await reader.screenshot({ path: `${SHOTS}/article-html-inbox-${pages.findIndex((p) => p[0] === title) + 1}.png` });
  }
  // what is wider than the frame can still be reached sideways
  equal(await reader.locator(".article-html iframe").evaluate((el) => {
    const d = (el as HTMLIFrameElement).contentDocument!;
    return getComputedStyle(d.documentElement).overflowX !== "hidden" && d.documentElement.scrollWidth > d.documentElement.clientWidth;
  }), true, "a wide page scrolls sideways");
  await reader.close();
}
