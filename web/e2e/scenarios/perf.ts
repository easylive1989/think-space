import { writeFileSync } from "node:fs";
import type { Page } from "playwright-core";
import sharp from "sharp";
import {
  buildArticleCard, buildBoardCard, buildLoopLink, buildLoopNode, buildPageCard, HIGHLIGHT_COLORS, orderBetween,
  type ElementInput,
} from "@think/shared";
import type { Harness } from "../harness";
import { eventually, visible } from "../assert";
import { defaultChapters, makeEpub, makePdf } from "../book-fixtures";
import { arrowBetween, card, createSpace, embed, fakeThirdParties, frame, imageElement, putElements, uploadEbook, uploadImage, uploadPdfArticle } from "../fixtures";
import { focusCanvas, measureFrames } from "../measure";
import { photo } from "../fake-picture";
import { painted } from "../highlight-helpers";

// spec section 4 targets
const LOAD_MAX_MS = 1000;
const FPS_MIN = 50;
const TYPING_MAX_MS = 50;
const RUNS = 3;
/** from page to page inside the site */
const INSIDE_MAX_MS = 500;
const AGAIN_MAX_MS = 100;
/** each board kind is measured RUNS times: more than run.ts's usual 5 minutes */
export const timeoutMs = 10 * 60_000;

// the 書庫's (docs/superpowers/specs/2026-10-31-ebook-reader-design.md)
const SHELF_MAX_MS = 1000;
const FIRST_PAGE_MAX_MS = 1500;
const SHELF_LISTED = 170;
const SHELF_BOOKS = 50;
const BIG_PAGES = 500;
/** an EPUB's page turn, from the key to the new page painted */
const TURN_MAX_MS = 100;
const BIG_CHAPTERS = 40;
/** a PDF read with highlights on its pages */
const PDF_HIGHLIGHTS = 30;

const COLS = 25;
const CELL_W = 600;
const CELL_H = 700;
const PHRASES = ["認知偏誤會讓我們高估自己的判斷", "系統一快速直覺，系統二緩慢理性", "定錨效應影響第一印象", "損失規避：失去的痛苦大於獲得的快樂"];
const longText = (i: number) => {
  const parts = [`第 ${i} 章筆記`];
  while (parts.join("").length < 2000) parts.push(`小節：${PHRASES[i % 4]}`, `重點：${PHRASES[(i + 1) % 4]}`, `${PHRASES.join("。")}。`);
  return parts.join("\n");
};
/** a sticky note of about 2000 characters, at a text card's old size (400×500), whose text scrolls; with a title (2026-12-10) */
const longCard = (i: number, at: { x: number; y: number }) => {
  const c = card("sticky", longText(i), at);
  c.data = { ...c.data, width: 400, height: 500, customData: { ...c.data.customData, title: `長便利貼 ${i}` } };
  return c;
};

/**
 * One in every 25 cells is a video and one a web page: 40 embeds among the 500 cards; one a board card (白板卡, 20) of
 * one of `boards`, other spaces; and one a highlight's card (20), put in by the server: where they go is returned.
 * Ten are 互動頁卡 (page cards) of `pages`: unframed until started, so they must cost no more than a cover. One in
 * every 25 is an article card (文章卡, 20) of one of `articles`, looked up with the mentions
 */
function seed(boards: string[], pages: string[], articles: string[]): { elements: ElementInput[]; quoteCells: { x: number; y: number }[] } {
  const quoteCells: { x: number; y: number }[] = [];
  const cards = Array.from({ length: 500 }, (_, i) => {
    const at = { x: (i % COLS) * CELL_W + 200, y: Math.floor(i / COLS) * CELL_H + 250 };
    if (i % COLS === 3) return embed(`https://www.youtube.com/watch?v=video${String(i).padStart(6, "0")}`, `影片 ${i}`, at);
    if (i % COLS === 7) return embed(`https://example.org/article/${i}`, `文章 ${i}`, at);
    // (no arrow ends at these)
    if (i % COLS === 12) { quoteCells.push(at); return null; }
    if (i % COLS === 22 && Math.floor(i / COLS) < 10) {
      return buildPageCard({ pageId: pages[Math.floor(i / COLS) % pages.length]!, title: `互動頁 ${i}`, ...at, width: 300, height: 200, index: null });
    }
    if (i % COLS === 17) return buildBoardCard({ spaceId: boards[Math.floor(i / COLS) % boards.length]!, ...at, index: null });
    if (i % COLS === 18) return buildArticleCard({ articleId: articles[Math.floor(i / COLS) % articles.length]!, ...at, index: null });
    return i % 10 === 0 ? longCard(i, at) : card("sticky", PHRASES[i % 4]!, at);
  });
  const arrows = Array.from({ length: 100 }, (_, k) => {
    const i = k * 5 - ((k * 5) % COLS === COLS - 1 ? 1 : 0);
    return arrowBetween(cards[i]!, cards[i + 1]!);
  });
  const frames = Array.from({ length: 20 }, (_, f) => frame(`圖 ${f + 1}`, -40, f * CELL_H - 40, 10 * CELL_W + 80, CELL_H - 60));
  return { elements: [...frames, ...cards.filter((c) => c !== null), ...arrows], quoteCells };
}

/** highlights' cards in the space: half quote an article (their source a mention of it), half a source typed in */
async function putHighlights(h: Harness, spaceId: string, cells: { x: number; y: number }[]) {
  const article = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "雙系統理論", body: PHRASES.join("\n\n") }) })).json()) as { id: string };
  for (const [k, at] of cells.entries()) {
    const quote = `${PHRASES[k % 4]}，${PHRASES[(k + 1) % 4]}。`;
    const source = k % 2 === 0 ? { doc: { kind: "article", id: article.id } } : { source: `紙本書 p.${k + 1}` };
    const res = await h.api("/api/highlights", { method: "POST", body: JSON.stringify({ quote, color: HIGHLIGHT_COLORS[k % 4], ...source }) });
    const id = ((await res.json()) as { highlight: { id: string } }).highlight.id;
    const placed = await h.api(`/api/spaces/${spaceId}/highlights`, { method: "POST", body: JSON.stringify({ highlightId: id, center: { x: at.x + 140, y: at.y + 100 } }) });
    if (!placed.ok) throw new Error(`placing a highlight failed: ${placed.status} ${await placed.text()}`);
  }
}

const pan = (page: Page) => measureFrames(page, async () => {
  await page.mouse.move(720, 450);
  for (let i = 0; i < 90; i++) {
    await page.mouse.wheel(i % 30 < 15 ? 40 : -40, 40);
    await page.waitForTimeout(16);
  }
});

/** from navigation start to the first card on screen */
/**
 * From page to page inside the site, from the press to what was asked for drawn (docs/adr/0113-pages-keep-what-they-had.md):
 * the inbox to an article, the board list to the 500-element board; and the board list opened again draws within a few frames
 */
async function insideTheSite(h: Harness, spaceId: string) {
  const runs: { article: number; board: number; again: number }[] = [];
  for (let i = 0; i < RUNS; i++) {
    const page = await h.newPage({ loggedIn: true });
    await fakeThirdParties(page);
    const timed = async (press: string, there: string) => {
      const took = page.evaluate((wanted) => new Promise<number>((done) => {
        addEventListener("pointerdown", () => {
          const at = performance.now();
          const timer = setInterval(() => {
            if (!document.querySelector(wanted)) return;
            clearInterval(timer);
            requestAnimationFrame(() => done(performance.now() - at));
          }, 4);
        }, { once: true, capture: true });
      }), there);
      await page.locator(press).first().click();
      return Math.round(await took);
    };
    await page.goto(`${h.baseUrl}/inbox`);
    await visible(page.locator(".inbox-list .inbox-item"));
    const article = await timed(".inbox-list .inbox-title", ".article-read");
    await page.locator('.app-ribbon [data-area="spaces"]').click();
    await visible(page.locator(".board-link"));
    await page.locator('.app-ribbon [data-area="books"]').click();
    await visible(page.locator(".books-page h1"));
    const again = await timed('.app-ribbon [data-area="spaces"]', ".board-link");
    const board = await timed(`.board-link[href="/s/${spaceId}"]`, ".card");
    runs.push({ article, board, again });
    await page.context().close();
  }
  const avg = (f: (r: (typeof runs)[number]) => number) => Math.round(runs.reduce((a, r) => a + f(r), 0) / runs.length);
  const [article, board, again] = [avg((r) => r.article), avg((r) => r.board), avg((r) => r.again)];
  console.log(`perf: inside the site: inbox to article ${article} ms, list to board ${board} ms, the list again ${again} ms`);
  return [
    article > INSIDE_MAX_MS && `inbox to article ${article}ms > ${INSIDE_MAX_MS}ms`,
    board > LOAD_MAX_MS && `list to board ${board}ms > ${LOAD_MAX_MS}ms`,
    again > AGAIN_MAX_MS && `the board list again ${again}ms > ${AGAIN_MAX_MS}ms`,
  ];
}

async function openAndTime(page: Page, url: string, selector = ".card") {
  await page.addInitScript((sel) => {
    new MutationObserver((_, obs) => {
      if (document.querySelector(sel)) { (window as any).__firstCard = performance.now(); obs.disconnect(); }
    }).observe(document, { childList: true, subtree: true });
  }, selector);
  await page.goto(url);
  // (one on screen: a space too big to show whole at the smallest zoom keeps cards it drew in its first view in the
  // page, hidden, once it shows the middle, and the page's first card can be one of them)
  await visible(page.locator(`${selector}:visible`).first());
  return Math.round(await page.evaluate(() => (window as any).__firstCard as number));
}

async function once(h: Harness, spaceId: string) {
  const page = await h.newPage({ loggedIn: true });
  await fakeThirdParties(page);
  const loadMs = await openAndTime(page, `${h.baseUrl}/s/${spaceId}`);

  // start from a readable zoom in the middle of the space, then from the zoomed-out overview
  // (a space opens showing all of it; Ctrl+0 brings it back to 100% around the middle)
  await page.waitForTimeout(500);
  await focusCanvas(page);
  await page.keyboard.press("Control+0");
  const firstCard = page.locator(".card.sticky:visible").first();
  await firstCard.waitFor();
  for (let i = 0; i < 8; i++) await page.keyboard.press("Control+Equal");
  const panned = await pan(page);
  await page.keyboard.press("Shift+1");
  await page.waitForTimeout(500);
  const overview = await pan(page);

  // typing in a ~2000 character sticky note
  await page.keyboard.press("Shift+1");
  await page.waitForTimeout(300);
  // Excalidraw's 10% minimum zoom cannot fit all 500 cards, so take any long card on screen: one whose middle is on
  // the canvas itself (a card past the canvas's edge still has a box, under the side bar, where a double click opens
  // 收件匣; one under a toolbar is not clicked either). An inactive card lets the pointer through to the canvas.
  const md = await page.evaluate(() => {
    for (const card of document.querySelectorAll<HTMLElement>(".card.sticky")) {
      if (!card.textContent?.includes("章筆記")) continue;
      const r = card.getBoundingClientRect();
      const under = r.width && r.height ? document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) : null;
      if (under && (card.contains(under) || under.matches("canvas.excalidraw__canvas.interactive"))) {
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      }
    }
    throw new Error("no long card on screen");
  });
  await page.mouse.dblclick(md.x + md.width / 2, md.y + md.height / 2);
  await page.waitForFunction(() => !!document.activeElement?.closest(".tiptap"), undefined, { timeout: 5000 });
  // typed with the card selected, its settings showing in Excalidraw's panel
  await page.locator(".App-menu__left .ts-card-panel .card-settings").waitFor({ timeout: 5000 });
  await page.evaluate(() => {
    const w = window as any;
    w.__keys = [];
    document.addEventListener("keydown", (e) => {
      const at = e.timeStamp;
      requestAnimationFrame((t) => w.__keys.push(t - at));
    }, true);
  });
  await page.keyboard.type("the quick brown fox jumps over the lazy dog again!", { delay: 40 });
  await page.waitForTimeout(200);
  const keys: number[] = await page.evaluate(() => (window as any).__keys);
  const typingMs = Math.round((keys.reduce((a, b) => a + b, 0) / keys.length) * 10) / 10;
  // let this run's last save land before the next run loads, or that run would rightly see someone else's change
  await page.keyboard.press("Escape");
  await page.waitForSelector('.sync-light[data-save="saved"]', { state: "attached", timeout: 10_000 });
  await page.context().close();
  return { loadMs, panned, overview, typingMs, typingMaxMs: Math.round(Math.max(...keys)) };
}

/** pdf.js's code, worker or data files */
const isPdfjs = (url: string) => /pdf\.worker|\/pdfjs-[\d.]+\/|pdfjs|pdf_viewer|pdf-facts|PdfReader/i.test(new URL(url).pathname);
/** 問 AI's dialog (ask/AskPage.tsx), asked for once its floating button is pressed */
const isAsk = (url: string) => /\/AskPage-[\w-]+\.js$/.test(new URL(url).pathname);
/** the list of keys (shell/ShortcutHelp.tsx), asked for once ? is pressed */
const isShortcutHelp = (url: string) => /\/ShortcutHelp-[\w-]+\.js$/.test(new URL(url).pathname);
/** foliate-js (the EPUB reader) and its unzipping; not epub-look (the font sizes, which articles share) */
const isFoliate = (url: string) => {
  const path = new URL(url).pathname;
  return /foliate|epub|\/zip[-.]/i.test(path) && !/\/epub-look-/.test(path);
};

/** from navigation start until an EPUB's first page is painted (foliate-js says where it is once it shows a page) */
async function timeUntilEpubPage(page: Page, url: string) {
  await page.addInitScript(() => {
    new MutationObserver((_, obs) => {
      const view = document.querySelector("foliate-view");
      if (!view) return;
      obs.disconnect();
      view.addEventListener("relocate", () => requestAnimationFrame(() => { (window as any).__page ??= performance.now(); }), { once: true });
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(url);
  await page.waitForFunction(() => (window as any).__page !== undefined, null, { timeout: 15_000 });
  return Math.round(await page.evaluate(() => (window as any).__page as number));
}

/** the times of page turns with the → key, from the key to the new page painted; chapters are crossed on the way */
const turnPages = (page: Page, turns: number) => page.evaluate(async (n) => {
  const view = document.querySelector("foliate-view")!;
  const times: number[] = [];
  for (let i = 0; i < n; i++) {
    const shown = new Promise<number>((done) => view.addEventListener("relocate", () => requestAnimationFrame(() => done(performance.now())), { once: true }));
    const start = performance.now();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    times.push((await shown) - start);
    // foliate-js takes no other turn for 100ms after one
    await new Promise((r) => setTimeout(r, 160));
  }
  return times;
}, turns);

/** from navigation start until `selector` is in the page */
async function timeUntil(page: Page, url: string, selector: string) {
  await page.addInitScript((sel) => {
    new MutationObserver((_, obs) => {
      if (document.querySelector(sel)) { (window as any).__seen = performance.now(); obs.disconnect(); }
    }).observe(document, { childList: true, subtree: true, attributes: true });
  }, selector);
  await page.goto(url);
  await page.locator(selector).first().waitFor({ state: "attached", timeout: 10_000 });
  return Math.round(await page.evaluate(() => (window as any).__seen as number));
}

/**
 * The 書庫: a shelf of 50 books (with covers) opens within a second; a 5MB, 500-page PDF has its first page drawn
 * within 1.5 seconds and scrolls at 50fps or better; nothing else (the home page, a canvas, an article, a visitor's landing) loads pdf.js.
 */
async function books(h: Harness, spaceId: string) {
  for (let i = 0; i < SHELF_BOOKS; i++) {
    const cover = await sharp({ create: { width: 600, height: 850, channels: 3, background: { r: (i * 37) % 255, g: (i * 91) % 255, b: 160 } } })
      .png().toBuffer();
    await uploadEbook(h, makePdf({ pages: 1, title: `書 ${i}`, salt: `shelf${i}` }), { title: `書 ${i}`, author: "作者", cover });
  }
  // and the books without a file Paul moved over from Notion (about 170), across categories, on the same shelf
  for (let i = 0; i < SHELF_LISTED; i++) {
    const res = await h.api("/api/listed-books", { method: "POST", body: JSON.stringify({ title: `紙本書 ${i}`, author: "作者", category: `類型 ${i % 8}` }) });
    if (!res.ok) throw new Error(`a book without a file failed: ${res.status}`);
  }
  const big = makePdf({ pages: BIG_PAGES, title: "很厚的書", fillerBytes: 8800, salt: "big" });
  if (big.length > 5_000_000 || big.length < 4_000_000) throw new Error(`the big PDF should be about 5MB, is ${big.length} bytes`);
  const book = await uploadEbook(h, big, { title: "很厚的書" });
  // the same file uploaded to 文件 (2026-12-05): a PDF article, read in the same pdf.js viewer
  const pdfArticle = (await uploadPdfArticle(h, big, { title: "很厚的講義", words: "第 1 頁" })).article;
  // highlighted on each of its first 30 pages, which it is scrolled through
  for (let n = 1; n <= PDF_HIGHLIGHTS; n++) {
    const res = await h.api("/api/highlights", {
      method: "POST",
      body: JSON.stringify({ quote: `Page ${n} of the test book.`, color: HIGHLIGHT_COLORS[n % 4], doc: { kind: "book", id: book.id }, locator: { kind: "pdf", page: n, offset: 0.2 }, where: `p.${n}` }),
    });
    if (!res.ok) throw new Error(`a PDF highlight failed: ${res.status} ${await res.text()}`);
  }
  // an EPUB near the limit: long chapters, and a cover that does not compress
  const noise = await sharp({ create: { width: 1100, height: 1100, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 40 } } }).png().toBuffer();
  const bigEpub = makeEpub({ title: "很長的小說", chapters: defaultChapters(BIG_CHAPTERS, 150), cover: noise, salt: "big" });
  if (bigEpub.length > 5_000_000 || bigEpub.length < 3_000_000) throw new Error(`the big EPUB should be about 4MB, is ${bigEpub.length} bytes`);
  const novel = await uploadEbook(h, bigEpub, { title: "很長的小說" });

  const shelf: number[] = [];
  const firstPage: number[] = [];
  const articleFirstPage: number[] = [];
  const scrolled: { avgFps: number; worstMs: number }[] = [];
  const pdfjsAsked: string[] = [];
  // what the readers do ask for: the names the check below goes by must still be the chunks' names
  const readerAsked: string[] = [];
  const epubAsked: string[] = [];
  const epubFirstPage: number[] = [];
  const turns: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const page = await h.newPage({ loggedIn: true });
    page.on("request", (r) => { if (isPdfjs(r.url())) pdfjsAsked.push(`shelf: ${r.url()}`); });
    // the last section is 未分類, the e-books (and the two big ones)
    shelf.push(await timeUntil(page, `${h.baseUrl}/books`, `.book-section:last-of-type .book-list > li:nth-child(${SHELF_BOOKS + 1})`));
    await page.context().close();

    const reader = await h.newPage({ loggedIn: true });
    reader.on("request", (r) => { readerAsked.push(r.url()); });
    // the first page drawn, wherever the book opens (after the first run, where the last one scrolled to); pdf.js takes
    // its "loadingIcon" off a page once the page is drawn
    firstPage.push(await timeUntil(reader, `${h.baseUrl}/books/${book.id}`, '.page[data-loaded="true"]:not(.loadingIcon) canvas'));
    // (the highlights are drawn: what is timed is the reader with them)
    if (i === 0) await eventually(async () => (await painted(reader, HIGHLIGHT_COLORS[1]!)).includes("Page1ofthetestbook."), true, "the first page's highlight drawn");
    await reader.mouse.move(700, 500);
    scrolled.push(await measureFrames(reader, async () => {
      for (let k = 0; k < 90; k++) {
        await reader.mouse.wheel(0, 120);
        await reader.waitForTimeout(16);
      }
    }));
    await reader.context().close();

    const inDocs = await h.newPage({ loggedIn: true });
    inDocs.on("request", (r) => { readerAsked.push(r.url()); });
    articleFirstPage.push(await timeUntil(inDocs, `${h.baseUrl}/read/${pdfArticle.id}`, '.pdf-article-view .page[data-loaded="true"]:not(.loadingIcon) canvas'));
    await inDocs.context().close();

    const epub = await h.newPage({ loggedIn: true });
    epub.on("request", (r) => { epubAsked.push(r.url()); if (isPdfjs(r.url())) pdfjsAsked.push(`epub: ${r.url()}`); });
    epubFirstPage.push(await timeUntilEpubPage(epub, `${h.baseUrl}/books/${novel.id}`));
    turns.push(...(await turnPages(epub, 16)));
    await epub.context().close();
  }
  // what draws formulas (文章裡的數學公式) is asked for by an article with one (and by none of the tour's pages)
  const mathAsked: string[] = [];
  {
    const withMath = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "公式", body: "根號 $\\sqrt{a}$" }) })).json()) as { id: string };
    const page = await h.newPage({ loggedIn: true });
    page.on("request", (r) => { mathAsked.push(r.url()); });
    await page.goto(`${h.baseUrl}/read/${withMath.id}`);
    await visible(page.locator(".article-read .math msqrt"));
    await page.context().close();
  }
  // 問 AI's dialog is asked for once its button is pressed, and not before
  const askAsked: string[] = [];
  {
    const page = await h.newPage({ loggedIn: true });
    page.on("request", (r) => { askAsked.push(r.url()); });
    await page.goto(`${h.baseUrl}/inbox`);
    const fab = page.getByRole("button", { name: "問 AI", exact: true });
    await visible(fab);
    await page.waitForTimeout(500);
    if (askAsked.some(isAsk)) throw new Error("問 AI's dialog downloaded before its button was pressed");
    await fab.click();
    // (no key in this browser: the dialog says so where the box would be)
    await visible(page.locator("dialog.ask-dialog .ask-main"));
    await page.context().close();
  }
  const mean = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
  const sorted = [...turns].sort((a, b) => a - b);
  const at = (q: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!);
  const result = {
    shelfMs: mean(shelf), firstPageMs: mean(firstPage), articleFirstPageMs: mean(articleFirstPage),
    scrollFps: Math.round((scrolled.reduce((a, r) => a + r.avgFps, 0) / scrolled.length) * 10) / 10,
    epubFirstPageMs: mean(epubFirstPage), turnMedianMs: at(0.5), turnP90Ms: at(0.9), turnMaxMs: Math.round(sorted.at(-1)!),
    bigPdfBytes: big.length, bigEpubBytes: bigEpub.length, runs: { shelf, firstPage, articleFirstPage, scrolled, epubFirstPage, turns: turns.map(Math.round) },
  };
  console.log(`perf (書庫): ${JSON.stringify(result)}`);
  return {
    result,
    failures: [
      result.shelfMs > SHELF_MAX_MS && `shelf of ${SHELF_BOOKS} books ${result.shelfMs}ms > ${SHELF_MAX_MS}ms`,
      result.firstPageMs > FIRST_PAGE_MAX_MS && `first page of a ${BIG_PAGES}-page PDF ${result.firstPageMs}ms > ${FIRST_PAGE_MAX_MS}ms`,
      result.articleFirstPageMs > FIRST_PAGE_MAX_MS && `first page of a ${BIG_PAGES}-page PDF article ${result.articleFirstPageMs}ms > ${FIRST_PAGE_MAX_MS}ms`,
      result.scrollFps < FPS_MIN && `PDF scroll ${result.scrollFps}fps < ${FPS_MIN}fps`,
      result.epubFirstPageMs > FIRST_PAGE_MAX_MS && `first page of a ${bigEpub.length}-byte EPUB ${result.epubFirstPageMs}ms > ${FIRST_PAGE_MAX_MS}ms`,
      result.turnP90Ms > TURN_MAX_MS && `EPUB page turn ${result.turnP90Ms}ms (9 in 10) > ${TURN_MAX_MS}ms`,
      pdfjsAsked.length > 0 && `pdf.js, foliate-js, Temml or 問 AI downloaded where it is not needed: ${pdfjsAsked.join(", ")}`,
      // the other way round: were a chunk renamed, the check above would see nothing anywhere
      !mathAsked.some(isMath) && "an article with a formula asked for nothing that counts as Temml: the check for it sees nothing",
      !readerAsked.some(isPdfjs) && "the PDF reader asked for nothing that counts as pdf.js: the check for it sees nothing",
      !epubAsked.some(isFoliate) && "the EPUB reader asked for nothing that counts as foliate-js: the check for it sees nothing",
      !askAsked.some(isAsk) && "the 問 AI button asked for nothing that counts as its dialog: the check for it sees nothing",
    ],
  };
}

/** what draws an article's formulas (cards/math-render.ts, with Temml) */
const isMath = (url: string) => /\/math-render-[\w-]+\.js$/.test(new URL(url).pathname);

/** 心智圖 (2026-11-26): a map this big opens, pans and is typed in as fast as a free board */
const MIND_NODES = 500;
/** what a mind map is drawn with (its page and its node editor) */
const isMindMap = (url: string) => /\/(MindMapPage|NodeEditor)-[\w-]+\.js$/.test(new URL(url).pathname);
/** Excalidraw comes with the free board's page */
const isExcalidraw = (url: string) => /\/CanvasPage-[\w-]+\.js$|excalidraw/i.test(new URL(url).pathname);

/**
 * A map of 500 nodes: eight main branches of six branches, each with about nine nodes under it; one node in eight on
 * two lines, one in ten mentioning an article (its name looked up)
 */
async function seedMindMap(h: Harness, article: string): Promise<string> {
  const res = await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name: "效能測試的心智圖", kind: "mindmap" }) });
  const id = (await res.json()).id as string;
  const centre = ((await (await h.api(`/api/spaces/${id}/elements`)).json()).elements as { id: string }[])[0]!.id;
  const nodes: ElementInput[] = [];
  let n = 0;
  const add = (parent: string, prev: string | null) => {
    const i = n++;
    const text = i % 10 === 0 ? `${PHRASES[i % 4]}，見 [[${article}|雙系統理論]]`
      : i % 8 === 0 ? `${PHRASES[i % 4]}\n第 ${i} 個想法` : `${PHRASES[i % 4]!.slice(0, 6 + (i % 7))} ${i}`;
    const node = { id: `mind${String(i).padStart(4, "0")}`, kind: "node" as const, text, data: { type: "mind", parent, order: orderBetween(prev, null) } };
    nodes.push(node);
    return node;
  };
  let mainPrev: string | null = null;
  for (let m = 0; m < 8; m++) {
    const main = add(centre, mainPrev);
    mainPrev = main.data.order;
    let branchPrev: string | null = null;
    for (let b = 0; b < 6; b++) {
      const branch = add(main.id, branchPrev);
      branchPrev = branch.data.order;
      let leafPrev: string | null = null;
      for (let l = 0; l < 9 && n < MIND_NODES - 1; l++) leafPrev = add(branch.id, leafPrev).data.order;
    }
  }
  while (n < MIND_NODES - 1) add(centre, mainPrev);
  await putElements(h, id, nodes);
  return id;
}

/** a 500-node map: opened within a second, panned at 50fps, typed in within 50ms; it downloads no Excalidraw, and no
 * 問 AI dialog until its ✨ is pressed */
async function mindMaps(h: Harness) {
  const article = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "雙系統理論", body: PHRASES.join("\n\n") }) })).json()).id as string;
  const mapId = await seedMindMap(h, article);
  const runs: { loadMs: number; panned: { avgFps: number }; overview: { avgFps: number }; typingMs: number }[] = [];
  const excalidrawAsked: string[] = [];
  const mapAsked: string[] = [];
  for (let i = 0; i < RUNS; i++) {
    const page = await h.newPage({ loggedIn: true });
    page.on("request", (r) => { mapAsked.push(r.url()); if (isExcalidraw(r.url())) excalidrawAsked.push(r.url()); });
    // until the map is placed and shown (it is hidden while its nodes are measured)
    const loadMs = await timeUntil(page, `${h.baseUrl}/s/${mapId}`, '.mind-layer:not([style*="visibility"]) .mind-node.centre');
    await page.waitForTimeout(500);
    const tools = page.getByRole("toolbar", { name: "心智圖的工具" });
    // a readable zoom (a map this big opens at 50%), then the whole map at once
    for (let k = 0; k < 4; k++) await tools.getByRole("button", { name: "放大" }).click();
    await page.waitForTimeout(200);
    const panned = await pan(page);
    await tools.getByRole("button", { name: "顯示全部" }).click();
    await page.waitForTimeout(300);
    const overview = await pan(page);
    // typing in a main branch: from each key to the next frame
    await tools.getByRole("button", { name: "放大" }).click();
    // not on a mention: clicking one opens what it names
    await page.locator(".mind-node.main:not(:has(a.mention))").first().click();
    await page.keyboard.press("F2");
    await page.waitForFunction(() => !!document.activeElement?.closest(".mind-editor .tiptap"), undefined, { timeout: 5000 });
    await page.evaluate(() => {
      const w = window as any;
      w.__keys = [];
      document.addEventListener("keydown", (e) => {
        const at = e.timeStamp;
        requestAnimationFrame((t) => w.__keys.push(t - at));
      }, true);
    });
    await page.keyboard.type(" the quick brown fox jumps over the lazy dog again!", { delay: 40 });
    await page.waitForTimeout(500);
    const keys: number[] = await page.evaluate(() => (window as any).__keys);
    const typingMs = Math.round((keys.reduce((a, b) => a + b, 0) / keys.length) * 10) / 10;
    await page.keyboard.press("Enter");
    await page.waitForSelector('.sync-light[data-save="saved"]', { state: "attached", timeout: 10_000 });
    await page.context().close();
    runs.push({ loadMs, panned, overview, typingMs });
  }
  {
    const page = await h.newPage({ loggedIn: true });
    page.on("request", (r) => { if (isExcalidraw(r.url())) excalidrawAsked.push(`opened: ${r.url()}`); });
    await page.goto(`${h.baseUrl}/s/${mapId}`);
    await visible(page.locator(".mind-node.centre"));
    await page.waitForLoadState("networkidle");
    await page.context().close();
  }
  const avg = (f: (r: (typeof runs)[number]) => number) => Math.round((runs.reduce((a, r) => a + f(r), 0) / runs.length) * 10) / 10;
  const result = { loadMs: avg((r) => r.loadMs), panFps: avg((r) => r.panned.avgFps), overviewPanFps: avg((r) => r.overview.avgFps), typingMs: avg((r) => r.typingMs), runs };
  console.log(`perf (心智圖): ${JSON.stringify(result)}`);
  return {
    result,
    failures: [
      result.loadMs > LOAD_MAX_MS && `mind map of ${MIND_NODES} nodes: load ${result.loadMs}ms > ${LOAD_MAX_MS}ms`,
      result.panFps < FPS_MIN && `mind map pan ${result.panFps}fps < ${FPS_MIN}fps`,
      result.overviewPanFps < FPS_MIN && `mind map overview pan ${result.overviewPanFps}fps < ${FPS_MIN}fps`,
      result.typingMs > TYPING_MAX_MS && `mind map typing ${result.typingMs}ms > ${TYPING_MAX_MS}ms`,
      excalidrawAsked.length > 0 && `a mind map downloaded Excalidraw: ${excalidrawAsked.join(", ")}`,
      mapAsked.some(isAsk) && `opening a mind map downloaded 問 AI's dialog: ${mapAsked.filter(isAsk).join(", ")}`,
      // the other way round: were a chunk renamed, the checks above would see nothing anywhere
      !mapAsked.some(isMindMap) && "a mind map asked for nothing that counts as its code: the check for it sees nothing",
    ],
  };
}

/** 系統循環圖 (2026-11-26): a diagram of 500 elements opens, pans and is typed in as fast as a free board */
const LOOP_ELEMENTS = 500;
const isLoopDiagram = (url: string) => /\/LoopDiagramPage-[\w-]+\.js$/.test(new URL(url).pathname);
/** a mind map's own page (not the node editor it lends a loop diagram) */
const isMindMapPage = (url: string) => /\/MindMapPage-[\w-]+\.js$/.test(new URL(url).pathname);

/**
 * A diagram of 500 elements: 40 loops of five variables (one in ten mentioning an article), each loop linked on to the
 * next and every other one back across two, then links between any two until there are 300: 200 variables, 300 links,
 * one in three −, one in seven delayed (more loops than are listed)
 */
async function seedLoopDiagram(h: Harness, article: string): Promise<string> {
  const res = await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name: "效能測試的系統循環圖", kind: "loops" }) });
  const id = (await res.json()).id as string;
  const vars: ElementInput[] = [];
  const links: ElementInput[] = [];
  let order: string | null = null;
  const next = () => (order = orderBetween(order, null));
  const v = (g: number, i: number) => `var${String(g * 5 + i).padStart(4, "0")}`;
  for (let g = 0; g < 40; g++) for (let i = 0; i < 5; i++) {
    const n = g * 5 + i;
    const text = n % 10 === 0 ? `${PHRASES[n % 4]!.slice(0, 8)} [[${article}|依據]]` : `${PHRASES[n % 4]!.slice(0, 4 + (n % 5))}${n}`;
    vars.push(buildLoopNode({ id: v(g, i), text, order: next() }));
  }
  const pairs = new Set<string>();
  const link = (from: string, to: string) => {
    if (from === to || pairs.has(`${from} ${to}`)) return;
    pairs.add(`${from} ${to}`);
    const k = links.length;
    links.push(buildLoopLink({ id: `lnk${String(k).padStart(4, "0")}`, from, to, order: next(), sign: k % 3 === 0 ? "-" : "+", delay: k % 7 === 0 }));
  };
  for (let g = 0; g < 40; g++) {
    for (let i = 0; i < 5; i++) link(v(g, i), v(g, (i + 1) % 5));
    if (g < 39) link(v(g, 2), v(g + 1, 0));
    if (g % 2 === 0 && g < 38) link(v(g + 2, 3), v(g, 1));
  }
  for (let i = 0; vars.length + links.length < LOOP_ELEMENTS; i++) link(vars[(i * 37) % 200]!.id, vars[(i * 53 + 11) % 200]!.id);
  await putElements(h, id, [...vars, ...links]);
  return id;
}

/** a 500-element loop diagram: opened within a second, panned at 50fps, typed in within 50ms; it downloads no
 * Excalidraw nor mind map, and nothing else downloads it */
async function loopDiagrams(h: Harness) {
  const article = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "迴路的依據", body: PHRASES.join("\n\n") }) })).json()).id as string;
  const diagramId = await seedLoopDiagram(h, article);
  const runs: { loadMs: number; panned: { avgFps: number }; overview: { avgFps: number }; typingMs: number }[] = [];
  const otherAsked: string[] = [];
  const diagramAsked: string[] = [];
  const other = (url: string) => isExcalidraw(url) || isMindMapPage(url);
  for (let i = 0; i < RUNS; i++) {
    const page = await h.newPage({ loggedIn: true });
    page.on("request", (r) => { diagramAsked.push(r.url()); if (other(r.url())) otherAsked.push(r.url()); });
    // until the diagram is laid out and shown (it is hidden while its variables are measured)
    const loadMs = await timeUntil(page, `${h.baseUrl}/s/${diagramId}`, '.loop-layer:not([style*="visibility"]) .loop-var');
    await page.waitForTimeout(500);
    const tools = page.getByRole("toolbar", { name: "系統循環圖的工具" });
    const panned = await pan(page);
    await tools.getByRole("button", { name: "顯示全部" }).click();
    await page.waitForTimeout(300);
    const overview = await pan(page);
    // typing in a variable: from each key to the next frame
    await page.reload();
    await page.locator('.loop-layer:not([style*="visibility"]) .loop-var').first().waitFor();
    await page.locator(".loop-var:not(:has(a.mention)) .loop-words").first().click();
    await page.keyboard.press("F2");
    await page.waitForFunction(() => !!document.activeElement?.closest(".loop-editor .tiptap"), undefined, { timeout: 5000 });
    await page.evaluate(() => {
      const w = window as any;
      w.__keys = [];
      document.addEventListener("keydown", (e) => {
        const at = e.timeStamp;
        requestAnimationFrame((t) => w.__keys.push(t - at));
      }, true);
    });
    await page.keyboard.type(" the quick brown fox jumps over the lazy dog again", { delay: 40 });
    await page.waitForTimeout(500);
    const keys: number[] = await page.evaluate(() => (window as any).__keys);
    const typingMs = Math.round((keys.reduce((a, b) => a + b, 0) / keys.length) * 10) / 10;
    await page.keyboard.press("Enter");
    await page.waitForSelector('.sync-light[data-save="saved"]', { state: "attached", timeout: 10_000 });
    await page.context().close();
    runs.push({ loadMs, panned, overview, typingMs });
  }
  {
    const page = await h.newPage({ loggedIn: true });
    page.on("request", (r) => { if (other(r.url())) otherAsked.push(`opened: ${r.url()}`); });
    await page.goto(`${h.baseUrl}/s/${diagramId}`);
    await visible(page.locator(".loop-var").first());
    await page.waitForLoadState("networkidle");
    await page.context().close();
  }
  const avg = (f: (r: (typeof runs)[number]) => number) => Math.round((runs.reduce((a, r) => a + f(r), 0) / runs.length) * 10) / 10;
  const result = { loadMs: avg((r) => r.loadMs), panFps: avg((r) => r.panned.avgFps), overviewPanFps: avg((r) => r.overview.avgFps), typingMs: avg((r) => r.typingMs), runs };
  console.log(`perf (系統循環圖): ${JSON.stringify(result)}`);
  return {
    result,
    failures: [
      result.loadMs > LOAD_MAX_MS && `loop diagram of ${LOOP_ELEMENTS} elements: load ${result.loadMs}ms > ${LOAD_MAX_MS}ms`,
      result.panFps < FPS_MIN && `loop diagram pan ${result.panFps}fps < ${FPS_MIN}fps`,
      result.overviewPanFps < FPS_MIN && `loop diagram overview pan ${result.overviewPanFps}fps < ${FPS_MIN}fps`,
      result.typingMs > TYPING_MAX_MS && `loop diagram typing ${result.typingMs}ms > ${TYPING_MAX_MS}ms`,
      otherAsked.length > 0 && `a loop diagram downloaded Excalidraw or the mind map: ${otherAsked.join(", ")}`,
      diagramAsked.some(isAsk) && `opening a loop diagram downloaded 問 AI's dialog: ${diagramAsked.filter(isAsk).join(", ")}`,
      // the other way round: were a chunk renamed, the checks above would see nothing anywhere
      !diagramAsked.some(isLoopDiagram) && "a loop diagram asked for nothing that counts as its code: the check for it sees nothing",
    ],
  };
}

/**
 * What each page leaves alone, one visit each (after every timing, on pages of their own): the home page (the inbox),
 * the board list, the 500-element free board, a visitor's landing and an article (no formula) never download pdf.js,
 * foliate-js, Temml, 問 AI, the shortcut help, nor any diagram's code; an empty mind map never downloads
 * the loop diagram's (a loop diagram uses the mind map's node editor too, so only each page's own chunk is looked for).
 */
async function tour(h: Harness, spaceId: string, articleId: string) {
  const made = async (name: string, kind: string) => (await (await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name, kind }) })).json()).id as string;
  const mapId = await made("沒有別的圖的心智圖", "mindmap");
  /** what the 書庫 and the panels are drawn with: none of it on the shell's pages */
  const isBooksCode = (url: string) => isPdfjs(url) || isFoliate(url) || isMath(url) || isAsk(url) || isShortcutHelp(url);
  const diagrams = [["mind map", isMindMap], ["loop diagram", isLoopDiagram]] as const;
  const shellPage = [isBooksCode, ...diagrams.map(([, is]) => is)];
  const pages: [who: string, url: string, loggedIn: boolean, drawn: string, refused: ((url: string) => boolean)[]][] = [
    ["home", h.baseUrl, true, ".inbox-page", shellPage], ["spaces", `${h.baseUrl}/spaces`, true, ".board-row", shellPage],
    ["canvas", `${h.baseUrl}/s/${spaceId}`, true, ".excalidraw", shellPage],
    ["visitor", `${h.baseUrl}/s/${spaceId}`, false, ".visitor-landing", shellPage], ["article", `${h.baseUrl}/read/${articleId}`, true, ".article-read", shellPage],
    ["mind map", `${h.baseUrl}/s/${mapId}`, true, ".mind-node.centre", [isLoopDiagram]],
  ];
  const asked: string[] = [];
  const freeAsked: string[] = [];
  for (const [who, url, loggedIn, drawn, refused] of pages) {
    const page = await h.newPage({ loggedIn });
    await fakeThirdParties(page);
    page.on("request", (r) => {
      if (who === "canvas") freeAsked.push(r.url());
      if (refused.some((is) => is(r.url()))) asked.push(`${who}: ${r.url()}`);
    });
    await page.goto(url);
    await visible(page.locator(drawn).first());
    await page.waitForLoadState("networkidle");
    await page.context().close();
  }
  return [
    asked.length > 0 && `downloaded where it is not needed (pdf.js, foliate-js, Temml, 問 AI, the shortcut help or a diagram's code): ${asked.join(", ")}`,
    // the other way round: were a chunk renamed, the check above would see nothing on the free board
    !freeAsked.some(isExcalidraw) && "a free board asked for nothing that counts as Excalidraw: the check for it sees nothing",
  ];
}

/** the code of any board's editor: Excalidraw, a mind map's, a loop diagram's */
const isBoardCode = (url: string) => /\/(CanvasPage|MindMapPage|LoopDiagramPage)-[\w-]+\.js$|excalidraw/i.test(new URL(url).pathname);

/**
 * 文章裡的白板 (2026-11-27): a long article with three boards embedded in it opens within a second, and downloads no
 * board's editor until one is expanded
 */
async function boardsInArticle(h: Harness, boards: string[]) {
  const body = [longText(0), ...boards.slice(0, 3).map((id) => `> [!BOARD] [[${id}|]]`), longText(1)].join("\n\n");
  const id = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "有三個白板的文章", body }) })).json()).id as string;
  const loads: number[] = [];
  const asked: string[] = [];
  for (let i = 0; i < RUNS; i++) {
    const page = await h.newPage({ loggedIn: true });
    page.on("request", (r) => { if (isBoardCode(r.url())) asked.push(r.url()); });
    loads.push(await openAndTime(page, `${h.baseUrl}/read/${id}`, ".board-embed-card .board-embed-name"));
    await page.waitForTimeout(300);
    await page.context().close();
  }
  const ms = Math.round(loads.reduce((a, b) => a + b, 0) / loads.length);
  console.log(`perf: an article with 3 boards ${ms} ms`);
  return {
    failures: [
      ms > LOAD_MAX_MS && `an article with 3 boards ${ms}ms > ${LOAD_MAX_MS}ms`,
      asked.length > 0 && `an article with boards downloaded a board's editor before one was expanded: ${asked.join(", ")}`,
    ],
  };
}

export async function run(h: Harness) {
  const spaceId = await createSpace(h, "效能測試");
  // the spaces its board cards show: half with a cover of their own
  const boards: string[] = [];
  for (let b = 0; b < 4; b++) {
    const id = await createSpace(h, `效能測試的鄰居 ${b + 1}`);
    if (b % 2 === 0) {
      const png = await sharp({ create: { width: 600, height: 400, channels: 3, background: b ? "#36c" : "#c63" } }).png().toBuffer();
      await h.api(`/api/spaces/${id}`, { method: "PATCH", body: JSON.stringify({ coverFileId: await uploadImage(h, png, "image/png") }) });
    }
    boards.push(id);
  }
  // the 互動頁 its page cards show (a skill's HTML: a script and a canvas)
  const pages: string[] = [];
  for (let p = 0; p < 2; p++) {
    const html = `<!doctype html><title>圖 ${p}</title><canvas id="c"></canvas><script>document.getElementById("c").getContext("2d").fillRect(0, 0, ${p + 10}, 10)</script>`;
    pages.push((await (await h.api("/api/pages", { method: "POST", body: html })).json()).id);
  }
  // the articles its article cards show: long ones, half in a folder
  const folder = (await (await h.api("/api/folders", { method: "POST", body: JSON.stringify({ name: "效能測試的資料夾" }) })).json()).id as string;
  const articles: string[] = [];
  for (let a = 0; a < 4; a++) {
    const body = JSON.stringify({ title: `效能測試的文章 ${a + 1}`, body: longText(a), ...(a % 2 === 0 ? { folderId: folder } : {}) });
    articles.push((await (await h.api("/api/articles", { method: "POST", body })).json()).id);
  }
  const { elements, quoteCells } = seed(boards, pages, articles);
  await putElements(h, spaceId, elements);
  await putHighlights(h, spaceId, quoteCells);

  const results: Awaited<ReturnType<typeof once>>[] = [];
  for (let i = 0; i < RUNS; i++) results.push(await once(h, spaceId));
  const avg = (f: (r: (typeof results)[number]) => number) =>
    Math.round((results.reduce((a, r) => a + f(r), 0) / results.length) * 10) / 10;
  const summary = {
    loadMs: avg((r) => r.loadMs),
    panFps: avg((r) => r.panned.avgFps),
    overviewPanFps: avg((r) => r.overview.avgFps),
    typingMs: avg((r) => r.typingMs),
  };
  // the owner's home page, the inbox, shows what waits there within a second
  const waiting = await h.api("/api/inbox/articles", { method: "POST", body: JSON.stringify({ title: "等著讀的", body: longText(2), source: "測試" }) });
  if (!waiting.ok) throw new Error(`sending into the inbox failed: ${waiting.status}`);
  const homeLoads: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const page = await h.newPage({ loggedIn: true });
    homeLoads.push(await openAndTime(page, `${h.baseUrl}/`, ".inbox-list .inbox-item"));
    await page.context().close();
  }
  const homeLoadMs = Math.round(homeLoads.reduce((a, b) => a + b, 0) / homeLoads.length);
  console.log(`perf: home (the inbox) ${homeLoadMs} ms`);
  console.log(JSON.stringify({ runs: results, summary }, null, 1));

  const embedded = await boardsInArticle(h, boards);
  const shelf = await books(h, spaceId);
  const maps = await mindMaps(h);
  const loops = await loopDiagrams(h);
  const article = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "另一篇", body: longText(1) }) })).json()).id as string;
  const toured = await tour(h, spaceId, article);
  const within = await insideTheSite(h, spaceId);
  const album = await manyImages(h);
  if (process.env.PERF_REPORT) {
    writeFileSync(process.env.PERF_REPORT, JSON.stringify({
      runs: results, summary, books: shelf.result, mindMap: maps.result, loopDiagram: loops.result,
    }, null, 1));
  }

  const failures = [
    summary.loadMs > LOAD_MAX_MS && `load ${summary.loadMs}ms > ${LOAD_MAX_MS}ms`,
    summary.panFps < FPS_MIN && `pan ${summary.panFps}fps < ${FPS_MIN}fps`,
    summary.overviewPanFps < FPS_MIN && `overview pan ${summary.overviewPanFps}fps < ${FPS_MIN}fps`,
    summary.typingMs > TYPING_MAX_MS && `typing ${summary.typingMs}ms > ${TYPING_MAX_MS}ms`,
    homeLoadMs > LOAD_MAX_MS && `home ${homeLoadMs}ms > ${LOAD_MAX_MS}ms`,
    ...embedded.failures,
    ...shelf.failures,
    ...maps.failures,
    ...loops.failures,
    ...toured,
    ...within,
    ...album,
  ].filter(Boolean);
  if (failures.length) throw new Error(failures.join("; "));
}

/** a board of thirty large images, all in view: panning stays smooth */
async function manyImages(h: Harness) {
  const board = await createSpace(h, "大相簿");
  const ids: string[] = [];
  for (let i = 0; i < 30; i++) ids.push(await uploadImage(h, await photo(10 + i)));
  await putElements(h, board, ids.map((id, i) => imageElement(id, (i % 6) * 700, Math.floor(i / 6) * 500)));
  const page = await h.newPage({ loggedIn: true });
  await page.goto(`${h.baseUrl}/s/${board}`);
  await page.waitForLoadState("networkidle");
  await focusCanvas(page);
  await page.keyboard.press("Shift+1");
  await page.waitForTimeout(1000);
  const fps = await measureFrames(page, async () => {
    await page.mouse.move(720, 450);
    for (let i = 0; i < 90; i++) { await page.mouse.wheel(i % 30 < 15 ? 40 : -40, 40); await page.waitForTimeout(16); }
  });
  await page.context().close();
  console.log(`perf: 30 images, overview pan ${fps.avgFps} fps, worst frame ${fps.worstMs} ms`);
  return [fps.avgFps < FPS_MIN && `30 images pan ${fps.avgFps}fps < ${FPS_MIN}fps`];
}
