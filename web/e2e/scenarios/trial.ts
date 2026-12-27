// 本機試用版 (try.thinkspace.page): the trial's site as Cloudflare Pages serves it (static files, nothing at /api/*),
// its Service Worker answering the page's API from the visitor's own database. docs/superpowers/specs/2026-11-19-trial-design.md 第 7 節.
import { createServer } from "node:http";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type BrowserContext, type Locator, type Page, type Request } from "playwright-core";
import { CONTENT_SECURITY_POLICY } from "../../../shared/src/csp";
import { chromiumArgs, findChrome, type Harness } from "../harness";
import { equal, eventually, gone, visible } from "../assert";
import { caretToEnd } from "../keys";
import { serveTrial, trialSite, writeTrialFeeds, type TrialServer } from "../trial-site";
import { exportFromSettings } from "./export";
import { makeEpub, makePdf } from "../book-fixtures";
import { TRIAL_FEEDS, type TrialFeeds, type TrialEntry } from "../../../trial/src/feeds";

const WEB = resolve(import.meta.dirname, "../..");
const WELCOME = "歡迎試用 Think Space";
const READING = "讀書筆記：快思慢想";
const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

interface Answer { status: number; body: any }
/** the page's own fetch: what its Service Worker answers */
function call(page: Page, path: string, init: { method?: string; body?: unknown } = {}): Promise<Answer> {
  return page.evaluate(async ({ path, method, body }) => {
    const res = await fetch(path, {
      method, headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: unknown = text;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    return { status: res.status, body: parsed };
  }, { path, method: init.method, body: init.body });
}
async function ok(page: Page, path: string, init: { method?: string; body?: unknown } = {}) {
  const res = await call(page, path, init);
  if (res.status >= 300) throw new Error(`${init.method ?? "GET"} ${path}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

/** opens `path` and waits until the Service Worker has the page and the app has drawn */
async function open(context: BrowserContext, s: TrialServer, path: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${s.url}${path}`);
  await ready(page);
  return page;
}
async function ready(page: Page) {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller && !document.getElementById("splash"), null, { timeout: 15_000 });
}
const spaceNamed = async (page: Page, name: string): Promise<string> =>
  ((await ok(page, "/api/spaces")) as { id: string; name: string }[]).find((sp) => sp.name === name)!.id;
const textsIn = async (page: Page, spaceId: string): Promise<string[]> =>
  ((await ok(page, `/api/spaces/${spaceId}/elements`)).elements as { text: string }[]).map((e) => e.text);
const card = (page: Page, text: string) => page.locator(".card", { hasText: text });

/**
 * 「正式版才有」(2026-12-19): `press` (a click on the opener, or what opens it) says `feature` is the site's, in a
 * dialog with 關於 Think Space; 知道了 closes it and the focus goes back to `back` (the opener); no API is asked
 */
async function siteOnly(page: Page, feature: string, press: Locator | (() => Promise<unknown>), back?: Locator) {
  const asked: string[] = [];
  const watch = (r: Request) => { if (new URL(r.url()).pathname.startsWith("/api/")) asked.push(`${r.method()} ${new URL(r.url()).pathname}`); };
  page.on("request", watch);
  try {
    if (typeof press === "function") await press(); else await press.click();
    const dialog = page.getByRole("dialog", { name: `「${feature}」是正式版的功能` });
    await visible(dialog);
    await visible(dialog.getByRole("link", { name: "關於 Think Space" }));
    await dialog.getByRole("button", { name: "知道了" }).click();
    await gone(dialog);
    const to = back ?? (typeof press === "function" ? undefined : press);
    if (to) await eventually(() => to.evaluate((el) => el === document.activeElement), true, `the focus back after 「${feature}」`);
  } finally {
    page.off("request", watch);
  }
  equal(asked, [], `no API asked for 「${feature}」`);
}

async function addSticky(page: Page, text: string, phone = false) {
  if (phone) {
    await page.getByRole("button", { name: "新增卡片" }).click();
    equal(await page.getByRole("menuitem", { name: "AI" }).count(), 0, "no AI 生成 in a phone's ＋");
    await page.getByRole("menuitem", { name: "新增便利貼" }).click();
  } else {
    await page.getByRole("button", { name: "新增便利貼" }).click();
  }
  await page.locator(".card-editor .tiptap").fill(text);
  await page.keyboard.press("Escape");
}

const HOUR = 3_600_000;
const entry = (feed: string, n: number): TrialEntry => ({
  guid: `${feed}-${n}`, url: `https://${feed}.example/${n}`, title: `${feed} 第 ${n} 則`, summary: `${feed} 第 ${n} 則的摘要`,
  publishedAt: Date.now() - n * HOUR, article: `*${feed}*\n\n${feed} 第 ${n} 則的全文在這裡。\n`,
});
function feedsFile(version: string, extra: TrialEntry[] = []): TrialFeeds {
  const reporter = TRIAL_FEEDS.find((f) => f.title === "報導者")!;
  const xkcd = TRIAL_FEEDS.find((f) => f.title === "xkcd")!;
  return {
    version,
    feeds: [
      { url: reporter.url, title: reporter.title, fetchedAt: Date.now(), items: [entry("reporter", 1), entry("reporter", 2)] },
      { url: xkcd.url, title: xkcd.title, fetchedAt: Date.now(), items: [...extra, entry("xkcd", 1)] },
      // not on the trial's list: never read
      { url: "https://elsewhere.example/feed", title: "清單以外", fetchedAt: Date.now(), items: [entry("elsewhere", 1)] },
    ],
  };
}

export async function run(h: Harness) {
  const site = await trialSite();
  writeTrialFeeds(site, feedsFile("v1"));
  const s = await serveTrial(site);
  const profiles: BrowserContext[] = [];
  const profile = async (options = DESKTOP) => {
    const context = await h.browser.newContext({ locale: "zh-TW", reducedMotion: "reduce", ...options });
    profiles.push(context);
    return context;
  };
  try {
    // 1. the first visit: the template's boards and the banner; nothing asked of a server's /api/*, no cookie
    // 15. and the site's pages carry the production site's CSP
    const a = await profile();
    const home = await open(a, s, "/");
    await home.waitForURL(`${s.url}/inbox`);
    await visible(home.locator(".trial-banner"));
    await home.goto(`${s.url}/spaces`);
    await visible(home.getByText(WELCOME).first());
    await visible(home.getByText(READING).first());
    equal((await a.cookies()).length, 0, "cookies");
    const page = await a.request.get(`${s.url}/spaces`);
    equal(page.headers()["content-security-policy"], CONTENT_SECURITY_POLICY, "the page's CSP");
    equal(page.headers()["x-robots-tag"], "noindex", "noindex");

    // 2. what is made stays: a sticky through the canvas, a folder, a note and a highlight in it, through a reload
    const welcome = await spaceNamed(home, WELCOME);
    const reading = await spaceNamed(home, READING);
    const canvas = await open(a, s, `/s/${welcome}`);
    await visible(card(canvas, "這是一塊白板").first());
    await addSticky(canvas, "試用的第一張便利貼");
    await eventually(async () => (await textsIn(canvas, welcome)).includes("試用的第一張便利貼"), true, "sticky kept");
    const folder = await ok(canvas, "/api/folders", { method: "POST", body: { name: "我的資料夾" } });
    const note = await ok(canvas, "/api/articles", {
      method: "POST", body: { title: "我的筆記", body: "前言\n\n這一段要畫線的句子在這裡。\n\n結尾", folderId: folder.id },
    });
    await ok(canvas, "/api/highlights", {
      method: "POST",
      body: { quote: "要畫線的句子", color: "green", doc: { kind: "article", id: note.id }, locator: { kind: "article", start: 6, prefix: "前言這一段", suffix: "在這裡。結尾" } },
    });
    await canvas.reload();
    await ready(canvas);
    await visible(card(canvas, "試用的第一張便利貼"));
    const reader = await open(a, s, `/read/${note.id}`);
    await visible(reader.getByText("這一段要畫線的句子在這裡。"));
    await visible(reader.getByText("我的資料夾"));
    // uploading a PDF or an HTML file into 文件 is the site's (2026-12-19: marked 正式版; pressed, in 29 below)
    await reader.locator(".reader-tree").getByRole("button", { name: "新增" }).click();
    await visible(reader.getByRole("menuitem", { name: "筆記" }));
    await visible(reader.getByRole("menuitem", { name: "上傳 PDF 或 HTML…（正式版）" }));
    await reader.keyboard.press("Escape");
    await reader.getByRole("tab", { name: "畫線" }).click();
    await visible(reader.locator(".hl-side-list").getByText("要畫線的句子"));
    // closed and opened again (a profile kept on disk)
    const keptDir = mkdtempSync(join(tmpdir(), "think-trial-profile-"));
    let disk = await reopened(keptDir);
    const keptBoard = await open(disk, s, "/spaces");
    const keptWelcome = await spaceNamed(keptBoard, WELCOME);
    await keptBoard.goto(`${s.url}/s/${keptWelcome}`);
    await ready(keptBoard);
    await addSticky(keptBoard, "關掉再開也在");
    await eventually(async () => (await textsIn(keptBoard, keptWelcome)).includes("關掉再開也在"), true, "kept on disk");
    await disk.close();
    disk = await reopened(keptDir);
    const again = await open(disk, s, `/s/${keptWelcome}`);
    await visible(card(again, "關掉再開也在"));
    await disk.close();

    // 3. search (a simplified query finds the traditional), [[ candidates, and 被提到
    const search = await open(a, s, `/search?q=${encodeURIComponent("损失规避")}`);
    await visible(search.getByText("損失規避").first());
    const targets = await ok(search, `/api/elements/search?q=${encodeURIComponent("損失")}`);
    equal(JSON.stringify(targets).includes("損失規避"), true, "[[ candidates");
    const mentions = await ok(search, `/api/spaces/${welcome}/mentioned-by`);
    equal(JSON.stringify(mentions).includes("怎麼用 Think Space"), true, "the note mentions the welcome board");

    // 19. what came after the first trial, in the template: a 文章卡 of the note on the welcome board (its folder and first
    // words), its title opening the note, whose [!TIP] quote is green
    const shown = await open(a, s, `/s/${welcome}`);
    const noteCard = shown.locator(".article-card");
    await visible(noteCard.locator(".article-card-place", { hasText: "試用說明" }));
    await visible(noteCard.locator(".article-card-excerpt", { hasText: "Think Space 是閱讀與思考的工作區" }));
    await noteCard.getByRole("button", { name: "打開文章「怎麼用 Think Space」" }).click();
    await shown.waitForURL(/\/read\/[^/?]+$/);
    const tip = shown.locator("blockquote.quote-green");
    await visible(tip);
    equal((await tip.innerText()).trim().startsWith("這段綠色的是有顏色的引言"), true, "the [!TIP] line is not shown");
    await visible(shown.getByRole("heading", { name: "收件匣" }));
    await visible(shown.getByRole("heading", { name: "卡片" }));

    // 4. a shared card: placed on the reading board too, a change to one copy shows on the other
    const lossCard = ((await ok(search, `/api/spaces/${reading}/elements`)).elements as any[]).find((e) => e.text.includes("損失規避"));
    const placed = await ok(search, `/api/spaces/${welcome}/cards`, { method: "POST", body: { from: lossCard.id } });
    const copy = (placed.element ?? placed) as { id: string; kind: string; text: string; data: any; version: number };
    const edited = { id: copy.id, kind: copy.kind, text: "損失規避：改過了", data: { ...copy.data, version: (copy.data.version ?? 1) + 1 } };
    const saved = await ok(search, `/api/spaces/${welcome}/elements`, {
      method: "PUT", body: { upserts: [edited], deletes: [], base: { [copy.id]: copy.version } },
    });
    equal(saved.conflicts, [], "no conflict");
    await eventually(async () => (await textsIn(search, reading)).includes("損失規避：改過了"), true, "the other copy changed");

    // 5. two tabs change the same card from the same version: the later one is told of the conflict
    const tab1 = await open(a, s, "/spaces");
    const tab2 = await open(a, s, "/spaces");
    const now = ((await ok(tab1, `/api/spaces/${welcome}/elements`)).elements as any[]).find((e) => e.id === copy.id);
    const write = (tab: Page, text: string) => ok(tab, `/api/spaces/${welcome}/elements`, {
      method: "PUT", body: { upserts: [{ id: now.id, kind: now.kind, text, data: now.data }], deletes: [], base: { [now.id]: now.version } },
    });
    equal((await write(tab1, "分頁一")).conflicts, [], "the first tab's save");
    equal((await write(tab2, "分頁二")).conflicts.map((c: { id: string }) => c.id), [now.id], "the second tab's conflict");

    // 6. what the trial has not: no entries for them, and their APIs are 404
    for (const [method, path] of [
      ["POST", "/api/videos"], ["POST", "/api/pages"], ["GET", "/api/pages/anypage"],
      ["POST", "/api/articles/import"], ["POST", "/api/articles/clip"], ["GET", "/api/tokens"],
      ["GET", "/api/settings/backup"], ["GET", "/api/settings/ai"], ["GET", "/api/oauth/connections"], ["GET", "/api/admin/accounts"],
      ["POST", `/api/spaces/${welcome}/ai`], ["POST", `/api/articles/${note.id}/ai`], ["GET", "/api/settings/agent"], ["POST", "/api/feeds"], ["POST", "/api/feed-groups"], ["POST", "/api/auth/login"],
      ["POST", "/api/bookmarks/preview"], ["POST", `/api/articles/${note.id}/brief`], ["GET", "/api/settings/brief"],
      ["GET", `/api/articles/${note.id}/versions`], ["GET", "/api/article-history/size"], ["POST", "/api/views"], ["GET", "/api/settings/review"],
      ["GET", "/api/review/invite"], ["POST", "/api/review/2026-12-10/ai"],
    ] as const) {
      equal((await call(tab1, path, { method, body: method === "POST" ? {} : undefined })).status, 404, `${method} ${path}`);
    }
    // 23. the kinds of board (2026-12-19): 新增白板 makes a 心智圖 and a 系統循環圖 too, built and kept after a reload
    const boards = await open(a, s, "/spaces");
    const newBoard = async (kind: string, name: string): Promise<string> => {
      await boards.goto(`${s.url}/spaces`);
      await boards.getByRole("button", { name: "新增白板", exact: true }).first().click();
      const making = boards.getByRole("dialog", { name: "新增白板" });
      await making.locator(".kind-choice label", { hasText: kind }).click();
      await making.getByLabel("名稱").fill(name);
      await making.getByRole("button", { name: "建立" }).click();
      await gone(making);
      const row = boards.locator(".board-row", { hasText: name });
      equal(await row.locator(".board-type").innerText(), kind, `the list says ${kind}`);
      await row.locator(".board-link").click();
      await boards.waitForURL(/\/s\/[^/]+$/);
      return new URL(boards.url()).pathname.split("/").pop()!;
    };
    const editingWords = () => boards.waitForFunction(() => !!document.activeElement?.closest(".tiptap"), null, { timeout: 10_000 });
    const map = await newBoard("心智圖", "試用的心智圖");
    await boards.locator(".mind-node.centre").click();
    await boards.keyboard.press("Tab");
    await editingWords();
    await boards.keyboard.type("第一章");
    await boards.keyboard.press("Enter");
    await eventually(async () => (await textsIn(boards, map)).sort(), ["第一章", "試用的心智圖"], "the map's nodes saved");
    await boards.reload();
    await ready(boards);
    await visible(boards.locator(".mind-node", { hasText: "第一章" }));
    const loops = await newBoard("系統循環圖", "試用的迴路");
    await boards.locator(".loop-empty").getByRole("button", { name: "新增變數" }).click();
    await editingWords();
    await boards.keyboard.type("閱讀量");
    await boards.keyboard.press("Tab");
    await editingWords();
    await boards.keyboard.type("想法");
    await boards.keyboard.press("Enter");
    await eventually(async () => (await textsIn(boards, loops)).filter(Boolean).sort(), ["想法", "閱讀量"], "the diagram's variables saved");
    await boards.reload();
    await ready(boards);
    await visible(boards.locator(".loop-var", { hasText: "想法" }));
    const settings = await open(a, s, "/settings");
    // 28. 設定 (2026-12-19): the site's parts, those needing its server marked 「正式版」 and saying so; 同步與備份 first
    const navItems = settings.locator(".settings-nav-item");
    equal(await navItems.evaluateAll((els) => els.map((e) => e.getAttribute("data-part"))),
      ["account", "backup", "reading", "ai", "speech", "connections", "trash", "trial"], "settings parts");
    equal(await navItems.filter({ has: settings.locator(".badge", { hasText: "正式版" }) }).evaluateAll((els) => els.map((e) => e.getAttribute("data-part"))),
      ["account", "ai", "speech", "connections"], "the parts marked 正式版");
    equal(await settings.locator('.settings-nav-item[aria-current="page"]').getAttribute("data-part"), "backup", "the part shown first");
    await visible(settings.locator(".settings-pane .notice", { hasText: "「Cloudflare 備份」是正式版的設定" }));
    for (const [part, label] of [["account", "帳號"], ["ai", "AI"], ["speech", "Podcast 逐字稿"], ["connections", "AI 連線與 API token"]]) {
      await navItems.and(settings.locator(`[data-part="${part}"]`)).click();
      await visible(settings.locator(".settings-pane .notice", { hasText: `「${label}」是正式版的設定` }));
      equal(await settings.locator(".settings-pane input, .settings-pane select").count(), 0, `nothing to set in ${label}`);
    }
    await navItems.and(settings.locator('[data-part="reading"]')).click();
    await visible(settings.getByRole("heading", { name: "電子書" }));
    await settings.goto(`${s.url}/settings`);
    await ready(settings);
    // 25. 匯出所有資料 (2026-12-19): 設定 › 同步與備份 downloads what is in the trial as the site's export does
    const exported = (await exportFromSettings(settings, s.url)).files;
    equal(JSON.parse(exported[`白板/${WELCOME}.excalidraw`] ?? "{}").type, "excalidraw", `the welcome board as an Excalidraw file: ${Object.keys(exported).join(", ")}`);
    equal(exported["白板/試用的心智圖.md"]?.includes("第一章"), true, "the mind map made above, as an outline");
    equal(Object.keys(exported).some((p) => p.startsWith("文章/試用說明/")), true, "the template's note in its folder");
    await settings.goto(`${s.url}/settings`);
    await ready(settings);

    // 26. pictures (2026-12-19): one put on a board with the image tool, one in a note from the toolbar, still there in
    //     a tab opened afterwards, and in the export as files
    const png = join(mkdtempSync(join(tmpdir(), "trial-pictures-")), "picture.png");
    writeFileSync(png, await sharp({ create: { width: 300, height: 200, channels: 3, background: "#1971c2" } }).png().toBuffer());
    const drawing = await a.newPage();
    // Chrome's own picker cannot be driven: Excalidraw falls back to <input type=file>, as in Safari
    await drawing.addInitScript(() => { delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker; });
    drawing.on("filechooser", () => {});
    await drawing.goto(`${s.url}/s/${welcome}`);
    await ready(drawing);
    await visible(card(drawing, "這是一塊白板").first());
    for (let attempt = 1; ; attempt++) {
      await drawing.mouse.click(700, 450);
      await drawing.keyboard.press("Escape");
      const chooser = drawing.waitForEvent("filechooser", { timeout: 8000 });
      await drawing.keyboard.press("9");
      try {
        await (await chooser).setFiles(png);
        break;
      } catch (err) {
        if (attempt === 3) throw err;
      }
    }
    await drawing.waitForTimeout(500);
    await drawing.mouse.click(700, 450);
    const boardImage = async () => ((await ok(drawing, `/api/spaces/${welcome}/elements`)).elements as { kind: string; data: { fileId?: string } }[])
      .find((e) => e.kind === "image")?.data.fileId;
    await eventually(async () => typeof (await boardImage()), "string", "the picture on the board saved");
    const writing = await open(a, s, `/read/${note.id}?edit`);
    await writing.locator(".article-body-editing .ProseMirror").click();
    await caretToEnd(writing, writing.locator(".article-body-editing .ProseMirror"));
    await writing.keyboard.press("Enter");
    const [noteChooser] = await Promise.all([writing.waitForEvent("filechooser"),
      writing.getByRole("toolbar", { name: "格式" }).getByRole("button", { name: "圖片／影片", exact: true }).click()]);
    await noteChooser.setFiles(png);
    await visible(writing.locator('.article-body-editing .ProseMirror img[src^="/api/files/"]'));
    await writing.locator(".article-body-editing .ProseMirror").press("ControlOrMeta+s");
    const noteImage = async () => /\/api\/files\/([A-Za-z0-9_-]{22})\//.exec((await ok(writing, `/api/articles/${note.id}`)).body)?.[1];
    await eventually(async () => typeof (await noteImage()), "string", "the picture in the saved note");
    const [boardPicture, notePicture] = [await boardImage(), await noteImage()];
    await writing.close();
    await drawing.close();
    const later = await open(a, s, `/read/${note.id}`);
    const shownPicture = later.locator(`img[src^="/api/files/${notePicture}/"]`);
    await visible(shownPicture);
    await eventually(() => shownPicture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), true, "the note's picture shown");
    equal((await call(later, `/api/files/${boardPicture}/display`)).status, 200, "the board's picture kept");
    const withPictures = (await exportFromSettings(later, s.url)).files;
    equal([`檔案/${boardPicture}.webp`, `檔案/${notePicture}.webp`].map((p) => typeof withPictures[p]), ["string", "string"], `the pictures exported: ${Object.keys(withPictures).filter((p) => p.startsWith("檔案/")).join(", ")}`);
    await later.close();
    // 29. 「正式版才有」(2026-12-19): what needs the site's server is where the site has it, and says so
    const fab = (page: Page) => page.getByRole("button", { name: "問 AI", exact: true });
    await siteOnly(settings, "問 AI", fab(settings));
    await siteOnly(settings, "問 AI", () => settings.keyboard.press("ControlOrMeta+j"));
    await siteOnly(canvas, "問 AI", fab(canvas));
    // 文件: the article's ⋯ (版本歷史, 複製連結) and the tree's ＋ (上傳檔案) marked 正式版
    const docs = await open(a, s, `/read/${note.id}`);
    await docs.waitForLoadState("networkidle");
    const more = docs.getByRole("button", { name: "更多動作" });
    for (const item of ["版本歷史…", "複製連結"]) {
      await siteOnly(docs, item.replace("…", ""), async () => {
        await more.click();
        const entry = docs.getByRole("menuitem", { name: `${item}（正式版）` });
        await visible(entry.locator(".badge", { hasText: "正式版" }));
        await entry.click();
      }, more);
    }
    equal(docs.url(), `${s.url}/read/${note.id}`, "no 版本歷史 page");
    const treeNew = docs.locator(".reader-tree").getByRole("button", { name: "新增" });
    await siteOnly(docs, "上傳檔案", async () => {
      await treeNew.click();
      await docs.getByRole("menuitem", { name: "上傳 PDF 或 HTML…（正式版）" }).click();
    }, treeNew);
    await docs.close();
    // the editor: 書籤 in the link box; a video picked with 圖片／影片 is not put in
    const editing = await open(a, s, `/read/${note.id}?edit`);
    await visible(editing.getByRole("toolbar", { name: "格式" }));
    // an address pasted on an empty line is a link, nothing offered
    const prose = editing.locator(".article-body-editing .ProseMirror");
    await prose.click();
    await caretToEnd(editing, prose);
    await editing.keyboard.press("Enter");
    await prose.evaluate((el) => {
      const data = new DataTransfer();
      data.setData("text/plain", "https://example.com/trial-page");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await visible(prose.getByText("https://example.com/trial-page"));
    await editing.waitForTimeout(300);
    equal(await editing.getByRole("group", { name: "貼上的網址" }).count(), 0, "no 書籤 offered for a pasted address");
    await prose.click();
    await caretToEnd(editing, prose);
    await editing.keyboard.press("Enter");
    await editing.getByRole("toolbar", { name: "格式" }).getByRole("button", { name: "連結", exact: true }).click();
    await editing.getByRole("textbox", { name: "網址" }).fill("https://example.com/trial-page");
    await siteOnly(editing, "書籤", editing.locator(".link-pop").getByRole("button", { name: "書籤" }), prose);
    const video = join(mkdtempSync(join(tmpdir(), "trial-video-")), "clip.mp4");
    writeFileSync(video, new Uint8Array(64));
    await prose.click();
    const mediaButton = editing.getByRole("toolbar", { name: "格式" }).getByRole("button", { name: "圖片／影片", exact: true });
    await siteOnly(editing, "影片", async () => {
      const [chooser] = await Promise.all([editing.waitForEvent("filechooser"), mediaButton.click()]);
      await chooser.setFiles(video);
    });
    equal(await prose.locator("video").count(), 0, "no video put in");

    // 13. another profile has its own trial: none of this one's
    const b = await profile();
    const other = await open(b, s, "/spaces");
    const otherWelcome = await spaceNamed(other, WELCOME);
    equal(otherWelcome === welcome, false, "a board of its own");
    equal((await textsIn(other, otherWelcome)).includes("試用的第一張便利貼"), false, "not the other profile's sticky");
    equal(((await ok(other, "/api/folders")) as { name: string }[]).some((f) => f.name === "我的資料夾"), false, "not its folder");

    // 7. 清空重來: the template alone again; a tab still on an old board is told its changes were not kept
    const reset = await open(a, s, "/settings/trial");
    reset.once("dialog", (d) => void d.accept());
    await reset.getByRole("button", { name: "清空重來" }).click();
    await visible(reset.locator(".trial-banner"));
    const fresh = await spaceNamed(reset, WELCOME);
    equal(fresh === welcome, false, "a new template");
    equal((await textsIn(reset, fresh)).includes("試用的第一張便利貼"), false, "the sticky is gone");
    equal(((await ok(reset, "/api/folders")) as { name: string }[]).map((f) => f.name), ["試用說明"], "the template's folder only");
    await addSticky(canvas, "清空之後才加的");
    await visible(canvas.getByText("找不到這個白板（試用資料可能清空重來過），變更沒有存"));

    // 8. full: says so, what is there still reads and deletes, and what did not fit never shows up
    const c = await profile();
    const filling = await open(c, s, "/spaces");
    const kept: string[] = [];
    let refused: Answer | undefined;
    for (let i = 0; i < 60 && !refused; i++) {
      const body = await filling.evaluate(() => Array.from({ length: 12_000 }, () => Math.random().toString(36).slice(2, 10)).join(" "));
      const res = await call(filling, "/api/articles", { method: "POST", body: { title: `大文章 ${i}`, body } });
      if (res.status === 413) refused = res;
      else if (res.status < 300) kept.push(res.body.id);
      else throw new Error(`filling: ${res.status} ${JSON.stringify(res.body)}`);
    }
    if (!refused) throw new Error("the trial never filled up");
    equal(refused.body, { error: "quota_exceeded" }, "the refusal");
    const titles = ((await ok(filling, "/api/articles")) as { title: string }[]).map((x) => x.title);
    equal(titles.filter((t) => t.startsWith("大文章")).length, kept.length, "only what was kept");
    equal((await call(filling, `/api/articles/${kept[0]}`)).status, 200, "reads");
    equal((await call(filling, `/api/articles/${kept[0]}`, { method: "DELETE" })).status < 300, true, "deletes");
    const fullBoard = await open(c, s, `/s/${await spaceNamed(filling, WELCOME)}`);
    await addSticky(fullBoard, "放不下的便利貼 " + "很長的內容".repeat(20_000));
    await visible(fullBoard.getByText(/沒有存：試用空間滿了/));
    await fullBoard.reload();
    await ready(fullBoard);
    await visible(card(fullBoard, "這是一塊白板").first());
    equal(await card(fullBoard, "放不下的便利貼").count(), 0, "what did not fit is not there");

    // 24. the trash (2026-12-19): what was deleted waits in 設定 › 垃圾桶 and comes back with 還原, from there or from
    //     the article itself; 清空垃圾桶 makes room again, with no 清空重來
    equal((await call(filling, `/api/articles/${kept[1]}`, { method: "DELETE" })).status < 300, true, "deletes another");
    const trashed = await open(c, s, `/read/${kept[1]}`);
    await trashed.locator(".trashed-notice").getByRole("button", { name: "還原" }).click();
    await visible(trashed.getByRole("heading", { name: "大文章 1", level: 1 }));
    equal((await call(filling, `/api/articles/${kept[1]}`)).status, 200, "back from the trash");
    for (const id of kept.slice(1, 4)) {
      const gone = await call(filling, `/api/articles/${id}`, { method: "DELETE" });
      equal(gone.status < 300, true, `deletes: ${gone.status} ${JSON.stringify(gone.body)}`);
    }
    const trash = await open(c, s, "/settings/trash");
    const trashRow = (title: string) => trash.locator(".trash-row", { hasText: title });
    await visible(trashRow("大文章 0"));
    await trashRow("大文章 1").getByRole("button", { name: "還原「大文章 1」" }).click();
    await visible(trash.locator(".toast", { hasText: "已還原「大文章 1」" }));
    equal((await call(filling, `/api/articles/${kept[1]}`)).status, 200, "restored from the trash");
    const bigBody = await filling.evaluate(() => Array.from({ length: 12_000 }, () => Math.random().toString(36).slice(2, 10)).join(" "));
    equal((await call(filling, "/api/articles", { method: "POST", body: { title: "放得下嗎", body: bigBody } })).status, 413, "the trash still takes room");
    await trash.getByRole("button", { name: "清空垃圾桶" }).click();
    await trash.getByRole("dialog", { name: "清空垃圾桶？" }).getByRole("button", { name: "清空垃圾桶" }).click();
    await visible(trash.getByText("垃圾桶是空的"));
    equal((await call(filling, "/api/articles", { method: "POST", body: { title: "放得下了", body: bigBody } })).status, 201, "room again once emptied");

    // 27. 書庫 (2026-12-19), as the site's: a book with no file in a 類型 of its own; a PDF and an EPUB whose title,
    //     author and cover the browser reads; the PDF read where it was left, highlighted, the highlight sent to a board
    const shelfContext = await profile();
    const shelf = await open(shelfContext, s, "/books");
    await visible(shelf.getByRole("heading", { name: "書庫", level: 1 }));
    await visible(shelf.getByRole("navigation").getByRole("link", { name: "書庫" }));
    type Listed = { title: string; author?: string; category?: string; bookId?: string };
    type Ebook = { id: string; title: string; author?: string; coverFileId?: string; progress?: { locator: { page?: number } } };
    const listed = async (title: string) => ((await ok(shelf, "/api/listed-books")) as Listed[]).find((b) => b.title === title);
    const ebookNamed = async (title: string) => ((await ok(shelf, "/api/books")) as Ebook[]).find((b) => b.title === title);
    const addBook = async (fields: { title: string; author?: string; category?: string }, ebook?: { name: string; mimeType: string; buffer: Buffer }) => {
      await shelf.goto(`${s.url}/books`);
      await ready(shelf);
      await shelf.getByRole("button", { name: "新增書" }).click();
      const dialog = shelf.getByRole("dialog", { name: "新增書" });
      await dialog.getByLabel("書名").fill(fields.title);
      if (fields.author) await dialog.getByLabel("作者").fill(fields.author);
      if (fields.category) {
        await dialog.getByLabel("類型", { exact: true }).selectOption({ label: "＋ 新增類型…" });
        await dialog.getByLabel("新的類型名稱").fill(fields.category);
        await dialog.getByLabel("新的類型名稱").press("Enter");
        await eventually(() => dialog.getByLabel("類型", { exact: true }).inputValue(), fields.category, "the new 類型 chosen");
      }
      if (ebook) await dialog.getByLabel(/電子書檔/).setInputFiles(ebook);
      await dialog.getByRole("button", { name: "新增" }).click();
      await eventually(async () => new URL(shelf.url()).pathname.startsWith("/books/listed/"), true, `${fields.title}'s page`);
    };
    await addBook({ title: "紙本的書", author: "某位作者", category: "心理學" });
    await eventually(async () => (await listed("紙本的書"))?.category, "心理學", "a book with no file, in its 類型");
    await addBook({ title: "快思慢想" }, { name: "kahneman.pdf", mimeType: "application/pdf", buffer: makePdf({ pages: 5, title: "快思慢想", author: "康納曼" }) });
    await addBook({ title: "原子習慣" }, { name: "atomic.epub", mimeType: "application/epub+zip", buffer: makeEpub({ title: "Atomic Habits", author: "James Clear" }) });
    const pdfBook = (await ebookNamed("快思慢想"))!;
    const epubBook = (await ebookNamed("Atomic Habits"))!;
    equal({ author: pdfBook.author, cover: !!pdfBook.coverFileId }, { author: "康納曼", cover: true }, "the PDF as the browser read it");
    equal(epubBook.author, "James Clear", "the EPUB's author, as the browser read it");
    equal((await listed("原子習慣"))?.bookId, epubBook.id, "the book's info has its file");
    await shelf.goto(`${s.url}/books`);
    await ready(shelf);
    await visible(shelf.locator(".book-row", { hasText: "快思慢想" }).locator("img.cover-image"));
    const bookReader = await open(shelfContext, s, `/books/${epubBook.id}`);
    await eventually(() => bookReader.locator("foliate-view").evaluate((el) => ((el as unknown as { lastLocation?: { range?: Range } }).lastLocation?.range?.toString() ?? "").includes("第 1 章第 1 段")),
      true, "the EPUB opens at its start");
    await bookReader.goto(`${s.url}/books/${pdfBook.id}`);
    await ready(bookReader);
    await visible(bookReader.locator('.page[data-page-number="1"] .textLayer span', { hasText: "標記1" }).first());
    await bookReader.getByLabel("頁碼").fill("4");
    await bookReader.getByLabel("頁碼").press("Enter");
    const pdfLine = (text: string) => bookReader.locator('.page[data-page-number="4"] .textLayer span', { hasText: text }).first();
    await visible(pdfLine("標記4"));
    await eventually(async () => (await ebookNamed("快思慢想"))?.progress?.locator.page, 4, "where it was read, kept");
    const from = (await pdfLine("認知偏誤").boundingBox())!;
    const to = (await pdfLine("系統一快速直覺").boundingBox())!;
    await bookReader.mouse.move(from.x + 2, from.y + from.height / 2);
    await bookReader.mouse.down();
    await bookReader.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
    await bookReader.mouse.move(to.x + to.width - 1, to.y + to.height / 2, { steps: 3 });
    await bookReader.mouse.up();
    await bookReader.getByRole("toolbar", { name: "畫線" }).getByRole("button", { name: "綠" }).click();
    type Item = { highlight: { id: string; color: string; quote: string } };
    await eventually(async () => ((await ok(bookReader, `/api/highlights?doc=${pdfBook.id}`)) as Item[]).length, 1, "the highlight saved");
    const tapAt = (await pdfLine("系統一快速直覺").boundingBox())!;
    await bookReader.mouse.click(tapAt.x + tapAt.width / 2, tapAt.y + tapAt.height / 2);
    await bookReader.getByRole("toolbar", { name: "這段畫線" }).getByRole("button", { name: "送到…" }).click();
    const sending = bookReader.getByRole("dialog", { name: "送到" });
    await sending.getByRole("option", { name: WELCOME }).waitFor({ state: "attached" });
    await sending.getByRole("combobox").selectOption({ label: WELCOME });
    await sending.getByRole("button", { name: "送出" }).click();
    await visible(sending.getByRole("status").filter({ hasText: `已送到「${WELCOME}」` }));
    const shelfWelcome = await spaceNamed(bookReader, WELCOME);
    await eventually(async () => ((await ok(bookReader, `/api/spaces/${shelfWelcome}/elements`)).elements as { kind: string }[]).some((e) => e.kind === "quote"),
      true, "the highlight's card on the board");
    await bookReader.reload();
    await ready(bookReader);
    await visible(bookReader.locator('.page[data-page-number="4"] .textLayer span', { hasText: "標記4" }).first());

    // 9. a forced reload (the page not the Service Worker's): never the visitor's front page, the page takes it back
    const hard = await open(a, s, "/");
    const cdp = await a.newCDPSession(hard);
    await cdp.send("Page.reload", { ignoreCache: true });
    await ready(hard);
    await visible(hard.locator(".trial-banner"));
    equal(await hard.locator(".visitor-landing").count(), 0, "no visitor front page");

    const apiAsked = () => s.requests.filter((r) => r.includes("/api/"));
    equal(apiAsked(), [], "requests to the static host's /api/* before another site tries");

    // 10. another site's form (a navigation) or fetch cannot write into the trial
    const evil = createServer((_, res) => {
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end(`<form method="post" enctype="text/plain" action="${s.url}/api/spaces"><input name='{"name":"壞人的白板","x":"' value='"}'></form>
        <script>fetch("${s.url}/api/spaces", { method: "POST", mode: "no-cors", body: '{"name":"壞人的白板二"}' }).finally(() => document.forms[0].submit());</script>`);
    });
    await new Promise<void>((done) => evil.listen(0, "127.0.0.1", done));
    try {
      const victim = await a.newPage();
      await victim.goto(`http://127.0.0.1:${(evil.address() as { port: number }).port}/`);
      await victim.waitForURL(`${s.url}/api/spaces`);
      equal(await victim.locator("body").innerText(), JSON.stringify({ error: "bad_origin" }), "the form's answer");
    } finally {
      evil.close();
    }
    const names = ((await ok(hard, "/api/spaces")) as { name: string }[]).map((x) => x.name);
    equal(names.some((n) => n.startsWith("壞人")), false, `nothing written: ${names.join(", ")}`);

    // 11. data the trial cannot use (not a database): only 清空重來, which brings the template
    const d = await profile();
    const before = await d.newPage();
    await before.goto(`${s.url}/sw.js`);
    await before.evaluate(() => new Promise<void>((done, fail) => {
      const req = indexedDB.open("think-trial", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => {
        const tx = req.result.transaction("kv", "readwrite");
        tx.objectStore("kv").put({ bytes: new TextEncoder().encode("這不是資料庫".repeat(100)), generation: 3 }, "db");
        tx.oncomplete = () => { req.result.close(); done(); };
        tx.onerror = () => fail(tx.error);
      };
      req.onerror = () => fail(req.error);
    }));
    const old = await open(d, s, "/");
    await visible(old.getByText("這份試用資料是舊版的"));
    old.once("dialog", (dlg) => void dlg.accept());
    await old.getByRole("button", { name: "清空重來" }).click();
    await visible(old.locator(".trial-banner"));
    await old.goto(`${s.url}/spaces`);
    await visible(old.getByText(WELCOME).first());

    // 12. a phone: the banner, a new sticky, still there after a reload
    const phone = await profile(PHONE);
    const small = await open(phone, s, "/");
    await visible(small.locator(".trial-banner"));
    const phoneBoard = await open(phone, s, `/s/${await spaceNamed(small, WELCOME)}`);
    await addSticky(phoneBoard, "手機上的便利貼", true);
    await eventually(async () => (await textsIn(phoneBoard, await spaceNamed(small, WELCOME))).includes("手機上的便利貼"), true, "phone sticky kept");
    await phoneBoard.reload();
    await ready(phoneBoard);
    await visible(card(phoneBoard, "手機上的便利貼"));
    // the site's five tabs, 書庫 a shelf, and 問 AI saying it is the site's
    equal(await small.getByRole("navigation", { name: "分頁列" }).locator(".tab-label").allInnerTexts(), ["收件匣", "文件", "書庫", "白板", "卡片"], "a phone's tabs");
    const shelfRead = ["/api/books", "/api/listed-books", "/api/book-categories"].map((path) =>
      small.waitForResponse((r) => new URL(r.url()).pathname === path));
    await small.getByRole("navigation", { name: "分頁列" }).getByRole("link", { name: "書庫" }).click();
    await small.waitForURL(`${s.url}/books`);
    await Promise.all(shelfRead);
    await siteOnly(small, "問 AI", small.getByRole("button", { name: "問 AI", exact: true }));

    // 18. the fixed RSS: the listed feeds' entries, no way to subscribe, change or remove; 略過, 移回, 放到文件 work and
    // keep the feed's text; a new trial-feeds.json brings its entries in once; nothing is fetched off its list
    const e = await profile();
    const outside: string[] = [];
    e.on("request", (r) => { if (r.url().includes(".example")) outside.push(r.url()); });
    const inbox = await open(e, s, "/inbox");
    await visible(inbox.getByText("reporter 第 1 則").first());
    await visible(inbox.getByText("xkcd 第 1 則").first());
    equal(await inbox.getByText("elsewhere 第 1 則").count(), 0, "a feed off the list");
    // 管理訂閱 as the site has it, saying it is the site's
    await siteOnly(inbox, "管理訂閱", inbox.locator(".inbox-side-actions").getByRole("button", { name: "管理訂閱" }));
    const row = (title: string) => inbox.locator(".inbox-item", { hasText: title });
    await row("reporter 第 2 則").getByRole("button", { name: "略過" }).click();
    await gone(row("reporter 第 2 則"));
    await inbox.getByRole("navigation", { name: "收件匣檢視" }).getByRole("link", { name: "全部", exact: true }).click();
    await inbox.locator(".inbox-item, li", { hasText: "reporter 第 2 則" }).getByRole("button", { name: "移回收件匣" }).click();
    await inbox.getByRole("link", { name: "待處理" }).click();
    await visible(row("reporter 第 2 則"));
    // 20. 閱讀 reads an entry's full text in the inbox, with no 翻譯 nor 產生逐字稿; 放到文件 from there opens it in 文件
    await row("reporter 第 2 則").getByRole("button", { name: "閱讀", exact: true }).click();
    await visible(row("reporter 第 2 則").getByRole("button", { name: "已抓全文" }));
    await row("reporter 第 2 則").getByRole("button", { name: "閱讀", exact: true }).click();
    await inbox.waitForURL(/\/inbox\/read\/[^/?]+$/);
    await visible(inbox.locator(".article-read").getByText("reporter 第 2 則的全文在這裡。"));
    // AI 簡介 and 翻譯 as the site has them, saying they are the site's (no audio here: no 逐字稿)
    const tools = inbox.locator(".inbox-article-actions.top");
    await siteOnly(inbox, "AI 簡介", tools.getByRole("button", { name: "AI 簡介" }));
    await siteOnly(inbox, "翻譯", tools.getByRole("button", { name: "翻譯" }));
    for (const name of [/逐字稿/, /^編輯$/]) equal(await inbox.getByRole("button", { name }).count(), 0, `no ${name}`);
    const readId = decodeURIComponent(inbox.url().split("/").pop()!);
    await inbox.getByRole("button", { name: "放到文件" }).first().click();
    await inbox.getByRole("menuitem", { name: "未分類" }).click();
    await inbox.waitForURL(`${s.url}/read/${readId}`);
    await visible(inbox.getByText("reporter 第 2 則的全文在這裡。"));
    await inbox.goto(`${s.url}/inbox`);
    await ready(inbox);
    await row("reporter 第 1 則").getByRole("button", { name: "放到文件" }).click();
    await inbox.getByRole("menuitem", { name: "未分類" }).click();
    await inbox.locator(".inbox-saved").getByRole("button", { name: "打開" }).click();
    await visible(inbox.getByText("reporter 第 1 則的全文在這裡。"));
    // a new file, and the inbox opened again (its Service Worker started anew, as after the browser was closed)
    writeTrialFeeds(site, feedsFile("v2", [entry("xkcd", 0)]));
    const sw = await e.newCDPSession(inbox);
    await sw.send("ServiceWorker.enable");
    await sw.send("ServiceWorker.stopAllWorkers");
    await inbox.goto(`${s.url}/inbox`);
    await ready(inbox);
    await visible(row("xkcd 第 0 則"));
    equal(await row("xkcd 第 1 則").count(), 1, "an entry once");
    equal(await row("reporter 第 1 則").count(), 0, "a saved entry stays saved");
    equal(outside, [], "nothing fetched from the feeds' sites");

    // 21. the card page: a sticky's words changed there change on its board; one deleted there leaves its board
    const ownBoard = await spaceNamed(inbox, WELCOME);
    const wall = await open(e, s, "/cards");
    const wallCards = wall.getByRole("list", { name: "卡片" });
    const wallMenu = async (text: string, item: string) => {
      await wallCards.locator(".wall-card", { hasText: text }).getByRole("button", { name: / 的選單$/ }).click();
      await wall.getByRole("menuitem", { name: item }).click();
    };
    await wallMenu("用箭頭把想法連起來", "編輯便利貼…");
    const editDialog = wall.getByRole("dialog", { name: "編輯便利貼" });
    await editDialog.locator(".wall-edit-face .tiptap").click();
    await wall.keyboard.press("ControlOrMeta+a");
    await wall.keyboard.type("在卡片頁改過的便利貼");
    await editDialog.getByRole("button", { name: "儲存" }).click();
    await gone(editDialog);
    await wallMenu("試用版的資料只存在這個瀏覽器", "刪除…");
    await wall.getByRole("dialog", { name: "要刪除這張便利貼嗎？" }).getByRole("button", { name: "刪除" }).click();
    await gone(wallCards.locator(".wall-card", { hasText: "試用版的資料只存在這個瀏覽器" }));
    const onBoard = await open(e, s, `/s/${ownBoard}`);
    await visible(card(onBoard, "在卡片頁改過的便利貼"));
    equal(await card(onBoard, "試用版的資料只存在這個瀏覽器").count(), 0, "deleted from the board");
    equal((await textsIn(onBoard, ownBoard)).some((t) => t.includes("用箭頭把想法連起來")), false, "the old words");

    // 22. an article put on a board from its search (加到這個白板) is a 文章卡 there, still after a reload
    const ownReading = await spaceNamed(onBoard, READING);
    const readingBoard = await open(e, s, `/s/${ownReading}`);
    await readingBoard.locator(".canvas-nav").getByRole("button", { name: "搜尋" }).click();
    await readingBoard.getByRole("searchbox", { name: "搜尋", exact: true }).fill("怎麼用");
    const found = readingBoard.getByRole("dialog", { name: "搜尋" });
    await found.locator(".article-hits li", { hasText: "怎麼用 Think Space" }).getByRole("button", { name: "加到這個白板" }).click();
    await gone(found);
    const added = readingBoard.locator(".article-card").getByRole("button", { name: "打開文章「怎麼用 Think Space」" });
    await visible(added);
    await eventually(async () => ((await ok(readingBoard, `/api/spaces/${ownReading}/elements`)).elements as { kind: string }[])
      .filter((x) => x.kind === "reading").length, 1, "the 文章卡 kept");
    await readingBoard.reload();
    await ready(readingBoard);
    await visible(added);

    // 17. the privacy policy says what the trial does with what is in it; the licenses page credits what its Service
    // Worker brings
    const privacy = await open(e, s, "/privacy");
    await visible(privacy.getByRole("heading", { name: "本機試用版（try.thinkspace.page）" }));
    const credits = await open(e, s, "/licenses");
    for (const name of ["@sqlite.org/sqlite-wasm", "hono", "zod", "opencc-js"]) await visible(credits.getByText(name, { exact: true }).first());

        // 14. the production site: no Service Worker, none of the trial's code or files; its /sw.js is one that lets go
    const prod = await profile();
    const prodPaths: string[] = [];
    prod.on("request", (r) => prodPaths.push(new URL(r.url()).pathname));
    const main = await prod.newPage();
    await main.goto(`${h.baseUrl}/`);
    await main.waitForFunction(() => !document.getElementById("splash"));
    const workers = () => main.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => r.length));
    equal(await workers(), 0, "no Service Worker on the production site");
    equal(prodPaths.filter((p) => p === "/sw.js" || p.endsWith(".wasm") || p === "/trial-feeds.json"), [], "the trial's files");
    const built = readdirSync(join(WEB, "dist/assets")).filter((f) => f.endsWith(".js"))
      .filter((f) => /api\/trial\/reset|think\.trial\.reloaded|site-only/.test(readFileSync(join(WEB, "dist/assets", f), "utf8")));
    equal(built, [], "the trial's code in the production build");
    // the trial's worker, served here by mistake, is replaced by this one, which lets go
    await main.evaluate(() => navigator.serviceWorker.register("/sw.js").then(() => undefined));
    await eventually(workers, 0, "the mistaken worker let go");

    // 1 (again). nothing in all of it reached a server's API but the other site's own fetch (no Service Worker sees a
    // request another site's page makes, and Pages has no API to answer it)
    equal(apiAsked(), ["POST /api/spaces"], "requests to the static host's /api/*");
  } finally {
    for (const context of profiles) await context.close().catch(() => {});
    await s.close();
  }
}

/** a browser profile kept on disk, so it can be closed and opened again */
function reopened(dir: string) {
  return chromium.launchPersistentContext(dir, { executablePath: findChrome(), headless: true, args: chromiumArgs(), locale: "zh-TW", ...DESKTOP });
}
