import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type BrowserContext } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import type { Harness } from "../harness";

/** the extension pages' chrome.tabs, as far as this scenario uses it */
declare const chrome: { tabs: { query(q: object): Promise<{ id?: number; url?: string }[]> } };

const SHOTS = process.env.E2E_SHOTS;
const EXTENSION = resolve(import.meta.dirname, "../../../extension");
/** a reply on X as X drew it in 2026-12 (the server's unit tests read it too) */
const X_POST = readFileSync(resolve(import.meta.dirname, "../../../server/test/fixtures/x-post.html"), "utf8");

/** Chrome names an unpacked extension after its folder: the first 32 hex digits of the path's SHA-256, as a–p */
const extensionId = (dir: string) => [...createHash("sha256").update(dir).digest("hex").slice(0, 32)]
  .map((d) => String.fromCharCode(97 + parseInt(d, 16))).join("");

/**
 * Branded Chrome stopped loading extensions from the command line, so this takes the Chromium Playwright downloads
 * (npx playwright-core install chromium), else CHROME_PATH.
 */
function chromiumPath(): string {
  const candidates: (string | undefined)[] = [];
  try { candidates.push(chromium.executablePath()); } catch { /* none downloaded */ }
  candidates.push(process.env.CHROME_PATH);
  const found = candidates.find((p): p is string => !!p && existsSync(p));
  if (!found) throw new Error("找不到 Chromium：先執行 npx playwright-core install chromium");
  return found;
}

export async function run(h: Harness) {
  // the extension as shipped, but allowed onto the test pages: the popup is opened in a tab of its own here, so no
  // click on the toolbar grants it the page (activeTab)
  // the real path (macOS's temporary folder is behind a link): the extension's id is made from it
  const work = realpathSync(mkdtempSync(join(tmpdir(), "think-clipper-")));
  const dir = join(work, "extension");
  cpSync(EXTENSION, dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  manifest.host_permissions = [...manifest.host_permissions, "<all_urls>"];
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  const id = extensionId(dir);

  let inboxVideo = "";
  // a page whose article only its script draws (as behind a paywall or in an app), with an ad hidden by its stylesheet
  const xParagraphs = Array.from({ length: 4 }, (_, i) => `X 的第 ${i + 1} 段：一則認不出格式的貼文，這段話寫得夠長，會被當成正文留下來。`);
  const paragraphs = Array.from({ length: 6 }, (_, i) => `第 ${i + 1} 段：只有在瀏覽器裡跑過程式才看得到的內文，這段夠長，會被當成正文。`);
  const site = createServer((req, res) => {
    // a YouTube channel's feed, its entry a video on the stand-in below
    if (req.url === "/channel.xml") {
      res.writeHead(200, { "content-type": "application/atom+xml; charset=utf-8" });
      return res.end(`<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>頻道 - YouTube</title>
        <entry><id>yt:video:vid2</id><title>收件匣的影片</title><link rel="alternate" href="${inboxVideo}"/>
        <published>${new Date().toISOString()}</published></entry></feed>`);
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<html><head><title>付費文章 - 範例網站</title><meta property="og:site_name" content="範例網站">
      <style>.ad { display: none }</style></head><body><nav>選單</nav><article id="a"><h1>付費文章</h1>
      <p class="paywall">請訂閱才能閱讀</p><div class="ad">隱藏的廣告</div></article>
      <script>
        const a = document.getElementById("a");
        document.querySelector(".paywall").remove();
        for (const t of ${JSON.stringify(paragraphs)}) { const p = document.createElement("p"); p.textContent = t; a.append(p); }
        const pick = document.createElement("p"); pick.id = "pick"; pick.textContent = "想單獨存下的這一句"; a.append(pick);
      </script></body></html>`);
  });
  site.listen(0, "127.0.0.1");
  await new Promise((r) => site.once("listening", r));
  const at = (path: string) => `http://127.0.0.1:${(site.address() as AddressInfo).port}${path}`;

  // a YouTube video, played by a stand-in on this machine that the browser takes for www.youtube.com (https: the
  // name is HSTS-preloaded): the page names its captions, as YouTube's does, and the extension fetches them there
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=www.youtube.com",
    "-keyout", join(work, "key.pem"), "-out", join(work, "cert.pem")], { stdio: "ignore" });
  const youtube = createHttpsServer({ key: readFileSync(join(work, "key.pem")), cert: readFileSync(join(work, "cert.pem")) }, (req, res) => {
    // X (x.com, also HSTS-preloaded): a post drawn as X draws it now, and one drawn in markup nothing recognises
    if (req.headers.host?.startsWith("x.com")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      if (req.url?.startsWith("/someone/status/2129147723576222190")) return res.end(X_POST);
      return res.end(`<html><head><title>Some One on X</title></head><body><main><div>對話</div>
        <div><span>Some One @someone · 5小時</span>${xParagraphs.map((t) => `<div>${t}</div>`).join("")}
        <div role="group"><button>回覆</button><button>轉發</button><button>喜歡</button></div></div></main></body></html>`);
    }
    const origin = `https://www.youtube.com:${(youtube.address() as AddressInfo).port}`;
    if (req.url?.startsWith("/api/timedtext")) {
      res.writeHead(200, { "content-type": "text/xml; charset=utf-8" });
      return res.end(`<?xml version="1.0"?><timedtext format="3"><body><p t="1000" d="2000"><s>大家好，</s><s>今天談測試。</s></p>
        <p t="65000" d="2000">第二句字幕</p></body></timedtext>`);
    }
    const v = new URL(req.url ?? "/", origin).searchParams.get("v") ?? "";
    const name = v === "vid12345678" ? "好影片" : "收件匣的影片";
    const player = { videoDetails: { videoId: v }, captions: { playerCaptionsTracklistRenderer: {
      captionTracks: [{ baseUrl: `${origin}/api/timedtext?v=${v}&lang=zh-TW`, languageCode: "zh-TW" }] } } };
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<html><head><title>${name} - YouTube</title><meta property="og:url" content="https://www.youtube.com/watch?v=${v}">
      <meta property="og:title" content="${name}"><meta property="og:description" content="影片說明"></head><body><h1>${name}</h1>
      <script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script></body></html>`);
  });
  youtube.listen(0, "127.0.0.1");
  await new Promise((r) => youtube.once("listening", r));
  const video = `https://www.youtube.com:${(youtube.address() as AddressInfo).port}/watch?v=vid12345678`;
  inboxVideo = `https://www.youtube.com:${(youtube.address() as AddressInfo).port}/watch?v=vid22222222`;
  const xPost = (path: string) => `https://x.com:${(youtube.address() as AddressInfo).port}${path}`;

  let context: BrowserContext | undefined;
  try {
    context = await chromium.launchPersistentContext(join(work, "profile"), {
      executablePath: chromiumPath(), headless: true, locale: "zh-TW",
      args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`,
        "--host-resolver-rules=MAP www.youtube.com 127.0.0.1, MAP x.com 127.0.0.1", "--ignore-certificate-errors", "--no-proxy-server"],
      ignoreHTTPSErrors: true,
    });
    const ctx = context;
    // a clip goes into the inbox, under 存網址
    const articles = async () => ((await (await h.api("/api/inbox?source=")).json()) as { id: string; title: string; url: string }[])
      .map((i) => ({ id: i.id, title: i.title, sourceUrl: i.url }));

    const options = await ctx.newPage();
    await options.goto(`chrome-extension://${id}/options.html`);
    const address = options.getByLabel("Think Space 網址");
    const article = await ctx.newPage();
    const tabOf = (url: string) => options.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, url);
    const clip = async (url: string) => {
      await article.goto(url);
      await visible(article.getByText("第 6 段"));
      const tabId = await tabOf(url);
      const popup = await ctx.newPage();
      await popup.goto(`chrome-extension://${id}/popup.html?tab=${tabId}`);
      return popup;
    };

    // just installed it knows no site: it says to set one in the options, and asks no site for anything
    equal(await address.inputValue(), "", "no site filled in");
    const asked: string[] = [];
    ctx.on("request", (r) => { if (r.url().includes("/api/")) asked.push(r.url()); });
    let popup = await clip(at("/post#top"));
    await visible(popup.getByText("還沒設定網站"));
    await visible(popup.getByText("先到選項填你的 Think Space 網址，再按一次擴充功能。"));
    equal(await popup.getByRole("link", { name: "打開選項" }).getAttribute("href"), `chrome-extension://${id}/options.html`, "options link");
    if (SHOTS) await popup.locator("main").screenshot({ path: `${SHOTS}/clipper-unset.png` });
    if (SHOTS) await options.locator("main").screenshot({ path: `${SHOTS}/clipper-options.png` });
    await popup.close();
    equal(asked, [], "nothing sent before a site is set");

    // the options point it at this server
    await address.fill(`${h.baseUrl}/read`);
    await options.getByRole("button", { name: "儲存" }).click();
    await visible(options.getByText("已儲存。"));

    // logged out: it asks for a login and saves nothing
    popup = await clip(at("/post#top"));
    await visible(popup.getByText("請先登入 Think Space"));
    equal(await popup.getByRole("link", { name: "登入" }).getAttribute("href"), `${h.baseUrl}/login`, "login link");
    equal(await articles(), [], "nothing saved logged out");
    await popup.close();

    // logged in on the site, one click saves the page as drawn to the inbox: the login cookie goes with the extension
    await ctx.request.post(`${h.baseUrl}/api/auth/login`, { data: { password: h.password } });
    popup = await clip(at("/post#top"));
    await visible(popup.getByText("已存到收件匣"));
    const [saved] = await articles();
    equal({ title: saved?.title, sourceUrl: saved?.sourceUrl }, { title: "付費文章", sourceUrl: at("/post") }, "saved article");
    await visible(popup.getByText("付費文章", { exact: true }));
    equal(await popup.getByRole("link", { name: "打開文章" }).getAttribute("href"), `${h.baseUrl}/inbox/read/${saved!.id}`, "open link");
    const body = ((await (await h.api(`/api/inbox/${saved!.id}`)).json()) as { body: string }).body;
    for (const [text, kept] of [["第 1 段", true], ["第 6 段", true], ["隱藏的廣告", false], ["請訂閱", false], ["選單", false]] as const) {
      equal(body.includes(text), kept, `${text} ${kept ? "kept" : "left out"}`);
    }
    await popup.close();

    // the same address again opens what was saved
    popup = await clip(at("/post"));
    await visible(popup.getByText("已經存過了"));
    equal(await popup.getByRole("link", { name: "打開存過的文章" }).getAttribute("href"), `${h.baseUrl}/inbox/read/${saved!.id}`, "open the saved one");
    await popup.close();

    // with text selected, it asks: only the selection, or the whole page
    await article.goto(at("/other"));
    await visible(article.getByText("想單獨存下的這一句"));
    await article.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.getElementById("pick")!);
      getSelection()!.addRange(range);
    });
    const tabId = await tabOf(at("/other"));
    popup = await ctx.newPage();
    await popup.goto(`chrome-extension://${id}/popup.html?tab=${tabId}`);
    await popup.getByRole("button", { name: "只存選取" }).click();
    await visible(popup.getByText("已存到收件匣"));
    await eventually(async () => (await articles()).length, 2, "selection saved");
    const piece = (await articles()).find((a) => a.sourceUrl === at("/other"))!;
    const pieceBody = ((await (await h.api(`/api/inbox/${piece.id}`)).json()) as { body: string }).body;
    equal({ title: piece.title, body: pieceBody.trim() }, { title: "付費文章 - 範例網站", body: "想單獨存下的這一句" }, "only the selection");

    // a YouTube video comes with its transcript, as in Obsidian Web Clipper
    await article.goto(video);
    await visible(article.getByText("好影片"));
    popup = await ctx.newPage();
    await popup.goto(`chrome-extension://${id}/popup.html?tab=${await tabOf(video)}`);
    await visible(popup.getByText("已存到收件匣"));
    const clipped = (await articles()).find((a) => a.sourceUrl === video)!;
    const transcript = ((await (await h.api(`/api/inbox/${clipped.id}`)).json()) as { body: string }).body;
    for (const text of ["影片說明", "Transcript", "**0:01** · 大家好，今天談測試。", "**1:05** · 第二句字幕"]) {
      equal(transcript.includes(text), true, `video kept ${text}`);
    }

    // the inbox saves a YouTube video through the extension, in a tab it opens and closes in the background, so the
    // transcript comes along (the server fetches nothing: the video is not even reachable from it)
    equal((await h.api("/api/feeds", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: at("/channel.xml") }) })).status, 201, "subscribed");
    const inbox = await ctx.newPage();
    await inbox.goto(`${h.baseUrl}/read/inbox`);
    await visible(inbox.getByText("收件匣的影片"));
    const tabs = ctx.pages().length;
    const feedVideo = inbox.locator(".inbox-item", { hasText: "收件匣的影片" });
    const listUrl = inbox.url();
    await feedVideo.getByRole("button", { name: "閱讀" }).click();
    // a background tab opens the video, the extension clips it and the server reads it in a worker (about a second);
    // the list stays where it is, the card saying its full text is fetched; 閱讀 again reads it in the inbox
    await visible(feedVideo.getByRole("button", { name: "已抓全文" }), 20_000);
    equal(inbox.url(), listUrl, "still in the inbox once the video is read");
    await feedVideo.getByRole("button", { name: "閱讀" }).click();
    await inbox.waitForURL(/\/inbox\/read\/[^/?]+$/);
    const heldId = decodeURIComponent(inbox.url().split("/").pop()!);
    const held = (await (await h.api(`/api/inbox/${heldId}`)).json()) as { body: string; sourceUrl: string };
    equal(held.sourceUrl, inboxVideo, "the video's article");
    for (const text of ["影片說明", "Transcript", "**0:01** · 大家好，今天談測試。"]) equal(held.body.includes(text), true, `inbox video kept ${text}`);
    await eventually(async () => ctx.pages().length, tabs, "the video's tab closed");
    const inDocs = (await (await h.api("/api/articles")).json()) as { sourceUrl?: string }[];
    equal(inDocs.some((a) => a.sourceUrl === inboxVideo), false, "still in the inbox, not in 文件");
    equal(inDocs.length, 0, "nothing the extension clipped is in 文件");

    // X: a post whose page the server does not recognise (X changed its markup?) is saved as before, with a note on
    // top of it that says so; one it recognises, and a page off X, have none
    const clipX = async (url: string, words: string) => {
      await article.goto(url);
      await visible(article.getByText(words).first());
      const xPopup = await ctx.newPage();
      await xPopup.goto(`chrome-extension://${id}/popup.html?tab=${await tabOf(url)}`);
      await visible(xPopup.getByText("已存到收件匣"));
      await xPopup.close();
      return (await articles()).find((a) => a.sourceUrl === url)!.id;
    };
    const oddUrl = xPost("/someone/status/1");
    const odd = await clipX(oddUrl, "X 的第 4 段");
    const reader = await ctx.newPage();
    await reader.goto(`${h.baseUrl}/inbox/read/${odd}`);
    const note = reader.getByRole("status").filter({ hasText: "認不出 X 的網頁格式" });
    await visible(note);
    equal(await note.getByRole("link", { name: "看原文" }).getAttribute("href"), oddUrl, "the note's link to the post");
    await visible(reader.getByText("X 的第 1 段", { exact: false }));
    const known = await clipX(xPost("/someone/status/2129147723576222190"), "First line of the post");
    for (const other of [known, saved!.id]) {
      await reader.goto(`${h.baseUrl}/inbox/read/${other}`);
      await visible(reader.locator(".article-body"));
      equal(await reader.locator(".clip-note").count(), 0, `no note on ${other === known ? "a post X draws as known" : "a page off X"}`);
    }
    // kept in 文件 before it is put away, it still says so there; 知道了 puts it away for good
    equal((await h.api(`/api/inbox/${odd}/keep`, { method: "POST", body: JSON.stringify({ folderId: null }) })).status < 300, true, "kept in 文件");
    await reader.goto(`${h.baseUrl}/read/${odd}`);
    await visible(note);
    await note.getByRole("button", { name: "知道了" }).click();
    await gone(note);
    await eventually(async () => "clipNote" in ((await (await h.api(`/api/articles/${odd}`)).json()) as object), false, "put away on the server");
    await reader.reload();
    await visible(reader.locator(".article-body"));
    equal(await reader.locator(".clip-note").count(), 0, "no note after reloading");
  } finally {
    await context?.close().catch(() => {});
    site.close();
    youtube.close();
    rmSync(work, { recursive: true, force: true });
  }
}
