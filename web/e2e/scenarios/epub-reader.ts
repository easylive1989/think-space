import type { Frame, Locator, Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import sharp from "sharp";
import { defaultChapters, makeEpub } from "../book-fixtures";
import { createSpace, getElements, uploadEbook } from "../fixtures";
import type { Harness } from "../harness";
import { highlightsOf } from "../highlight-helpers";

interface Ebook { id: string; progress?: { locator: { kind: string; cfi?: string }; fraction: number } }
interface View extends HTMLElement {
  lastLocation: { fraction: number; cfi: string; range: Range } | null;
  renderer: HTMLElement & { getContents(): { doc: Document; index: number }[] };
  goTo(target: string | number): Promise<unknown>;
}

/** where the EPUB reader is: how far into the book, and the text on the screen */
const where = (page: Page) => page.locator("foliate-view").evaluate((el) => {
  const loc = (el as View).lastLocation;
  return { fraction: loc?.fraction ?? -1, text: loc?.range?.toString() ?? "" };
});
const shown = async (page: Page, text: string, what: string) => {
  await eventually(async () => (await where(page)).text.includes(text), true, what);
};
/** the computed style of the book's first paragraph, in its iframe */
const paragraph = (page: Page) => page.locator("foliate-view").evaluate((el) => {
  const doc = (el as View).renderer.getContents()[0]!.doc;
  const style = doc.defaultView!.getComputedStyle(doc.querySelector("p")!);
  return { size: style.fontSize, color: style.color };
});

/** the page of the chapter the bar shows ("本章 3／12"), as numbers; null while it shows none */
const chapterPage = async (page: Page) => {
  const label = page.getByLabel("頁碼");
  if ((await label.count()) === 0) return null;
  const m = /^本章 (\d+)／(\d+)$/.exec(((await label.textContent()) ?? "").trim());
  if (!m) throw new Error(`the chapter's page reads "${await label.textContent()}"`);
  return { current: Number(m[1]), total: Number(m[2]) };
};

export async function run(h: Harness) {
  const getEbook = async (id: string) => (await (await h.api(`/api/books/${id}`)).json()) as Ebook;
  const book = await uploadEbook(h, makeEpub({ title: "思考的藝術", author: "杜伯里", chapters: defaultChapters(4, 40) }), { title: "思考的藝術" });

  // from the shelf to the book: its first page
  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/books`);
  await owner.getByRole("link", { name: "思考的藝術" }).click();
  await owner.waitForURL(`**/books/${book.id}`);
  await visible(owner.getByRole("heading", { name: "思考的藝術", level: 1 }));
  await shown(owner, "第 1 章第 1 段", "the book opens at its start");
  equal(await owner.getByText("載入中…").count(), 0, "loaded");

  // the bar tells which page of the chapter is shown, of how many
  await eventually(async () => (await chapterPage(owner))?.current, 1, "the first page of chapter 1");
  const chapterOne = (await chapterPage(owner))!;
  if (chapterOne.total < 2) throw new Error(`chapter 1 has ${chapterOne.total} pages, it should have more than one`);

  // the pages turn with the keys and the arrows at the sides
  const first = await where(owner);
  await owner.keyboard.press("ArrowRight");
  await eventually(async () => (await where(owner)).fraction > first.fraction, true, "→ turns to the next page");
  const second = await where(owner);
  if (second.text === first.text) throw new Error("the next page shows other text");
  await owner.getByRole("button", { name: "下一頁" }).click();
  await eventually(async () => (await where(owner)).fraction > second.fraction, true, "the arrow at the right turns too");
  await owner.keyboard.press("ArrowLeft");
  await eventually(async () => (await where(owner)).text, second.text, "← turns back");
  await visible(owner.getByLabel("讀到哪"));
  await eventually(() => chapterPage(owner), { current: 2, total: chapterOne.total }, "the page of the chapter turns with it");

  // the table of contents leads into the book
  await owner.getByRole("button", { name: "目錄" }).click();
  await owner.getByRole("complementary", { name: "目錄" }).getByRole("button", { name: "第 3 章" }).click();
  await shown(owner, "第 3 章第 1 段", "the contents' entry opens its chapter");
  await eventually(async () => (await chapterPage(owner))?.current, 1, "a new chapter counts from its first page");
  const chapterThree = (await chapterPage(owner))!;

  // a bigger text, and a dark page, chosen on 設定, for every book
  const before = await paragraph(owner);
  const setLook = async (steps: number, theme: string) => {
    await owner.goto(`${h.baseUrl}/settings/reading`);
    const size = owner.getByRole("group", { name: "電子書字級" });
    await visible(size);
    for (let i = 0; i < Math.abs(steps); i++) await size.getByRole("button", { name: steps > 0 ? "放大字級" : "縮小字級" }).click();
    await owner.getByRole("group", { name: "電子書主題" }).getByRole("button", { name: theme }).click();
    await owner.goto(`${h.baseUrl}/books/${book.id}`);
  };
  await setLook(2, "暗色");
  await shown(owner, "第 3 章", "back in the chapter it was in");
  await eventually(async () => parseFloat((await paragraph(owner)).size), parseFloat(before.size) * 1.2, "the text is 120% of its size");
  await eventually(async () => ((await chapterPage(owner))?.total ?? 0) > chapterThree.total, true,
    "bigger text: the chapter has more pages (counted as laid out)");
  await eventually(async () => (await paragraph(owner)).color, "rgb(212, 212, 212)", "light text on a dark page");
  equal(await owner.locator(".epub-reader").evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(28, 28, 30)", "the dark page");
  // the contents stay open at the left, as they were left on this device
  await visible(owner.getByRole("complementary", { name: "目錄" }));
  // a click on the book's page leaves the focus there (the page is a document of its own)
  const pageBox = (await owner.locator(".epub-reader").boundingBox())!;
  await owner.mouse.click(pageBox.x + pageBox.width / 2, pageBox.y + pageBox.height / 2);
  equal(await owner.evaluate(() => document.activeElement?.tagName), "FOLIATE-VIEW", "the focus is in the book's page");

  // search in the book: the reader's own keys work from the book's page too (the focus is still there), not the
  // browser's find
  await owner.keyboard.press("Control+f");
  const findBox = owner.getByRole("searchbox", { name: "在書裡搜尋" });
  await findBox.fill("段落標記4-7");
  await eventually(() => owner.getByRole("search").getByRole("status").textContent(), "1 / 1", "one match");
  await shown(owner, "段落標記4-7", "the match is shown");
  await findBox.fill("這是第 2 章");
  await eventually(() => owner.getByRole("search").getByRole("status").textContent(), "1 / 40", "a match in each paragraph of chapter 2");
  await findBox.press("Enter");
  await eventually(() => owner.getByRole("search").getByRole("status").textContent(), "2 / 40", "Enter: the next one");
  await findBox.press("Shift+Enter");
  await findBox.press("Shift+Enter");
  await eventually(() => owner.getByRole("search").getByRole("status").textContent(), "40 / 40", "back round to the last");
  await findBox.fill("沒有這段話");
  await eventually(() => owner.getByRole("search").getByRole("status").textContent(), "找不到", "nothing");
  await owner.getByRole("button", { name: "關閉搜尋" }).click();

  // where it was left is kept, and the book opens there again, as it was shown (the contents are still open)
  await owner.getByRole("complementary", { name: "目錄" }).getByRole("button", { name: "第 4 章" }).click();
  await shown(owner, "第 4 章第 1 段", "chapter 4");
  // (an earlier page's place may be kept first: it is chapter 4's that is waited for)
  await eventually(async () => {
    const kept = (await getEbook(book.id)).progress;
    return kept?.locator.kind === "epub" && kept.fraction > 0.6 && kept.fraction < 1;
  }, true, "progress kept: an EPUB's place, most of the way through", 8000);
  await owner.reload();
  await shown(owner, "第 4 章第 1 段", "reopened where it was left");
  equal(await paragraph(owner), { size: `${parseFloat(before.size) * 1.2}px`, color: "rgb(212, 212, 212)" }, "with the same look");
  await setLook(-2, "亮色");
  await shown(owner, "第 4 章第 1 段", "and back to its own look");

  // a book set vertically (直排) turns from right to left: forward is to the left
  const vertical = await uploadEbook(h, makeEpub({ title: "直排的書", vertical: true, salt: "vertical" }), { title: "直排的書" });
  await owner.goto(`${h.baseUrl}/books/${vertical.id}`);
  await shown(owner, "第 1 章第 1 段", "the vertical book opens");
  equal(await owner.locator(".epub-turn.left").getAttribute("aria-label"), "下一頁", "the arrow at the left goes on");
  const start = await where(owner);
  await owner.keyboard.press("ArrowLeft");
  await eventually(async () => (await where(owner)).fraction > start.fraction, true, "← goes forward in a vertical book");
  const writing = await owner.locator("foliate-view").evaluate((el) => {
    const doc = (el as View).renderer.getContents()[0]!.doc;
    return doc.defaultView!.getComputedStyle(doc.documentElement).writingMode;
  });
  equal(writing, "vertical-rl", "set vertically");

  // a book that tries to run script: its scripts and handlers are taken out before the chapter is built (and the
  // site's CSP, which the chapter's iframe inherits, would stop them anyway); the chapter is shown all the same
  const scripted = await uploadEbook(h, makeEpub({ title: "夾帶程式的書", withScript: true, salt: "script" }), { title: "夾帶程式的書" });
  const opened = await owner.goto(`${h.baseUrl}/books/${scripted.id}`);
  if (!/script-src 'self'/.test(opened?.headers()["content-security-policy"] ?? "")) throw new Error("the book page has no CSP");
  await shown(owner, "第 1 章第 1 段", "the scripted book opens");
  await owner.locator("foliate-view").evaluate((el) => (el as View).goTo(3));
  await shown(owner, "這一章試著執行 script", "its scripted chapter is shown");
  await owner.waitForTimeout(500);
  equal(await owner.evaluate(() => (window as { __epubScript?: string }).__epubScript), undefined, "no script of the book ran");
  const leftover = await owner.locator("foliate-view").evaluate((el) => {
    const doc = (el as View).renderer.getContents().map((c) => c.doc).find((d) => d.body?.textContent?.includes("試著執行 script"));
    if (!doc) return "chapter not loaded";
    const handlers = Array.from(doc.querySelectorAll("*")).flatMap((e) => Array.from(e.attributes).filter((a) => /^on/i.test(a.name)).map((a) => a.name));
    return { scripts: doc.querySelectorAll("script").length, handlers, image: doc.querySelector("img")?.getAttribute("alt") };
  });
  equal(leftover, { scripts: 0, handlers: [], image: "x" }, "the chapter is shown without its scripts and handlers");

  // a phone: the whole screen, a tap at a side turns the page, a tap in the middle hides the bar, a swipe turns too
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/books/${book.id}`);
  await shown(phone, "第 4 章", "the phone opens where the book was left");
  equal(await phone.getByRole("navigation", { name: "分頁列" }).count(), 0, "no tab bar");
  equal(await phone.locator(".epub-turn").count(), 0, "no arrows: taps turn the pages");
  // the bar has room for the chapter's page and how far, beside the contents and the highlights
  await eventually(async () => (await chapterPage(phone)) !== null, true, "the chapter's page on a phone");
  await visible(phone.getByLabel("讀到哪"));
  const onBar = async (name: string, el: Locator) => {
    const b = (await el.boundingBox())!;
    return { name, left: b.x, right: b.x + b.width };
  };
  const barItems = [
    await onBar("contents", phone.getByRole("button", { name: "目錄", exact: true })),
    await onBar("page", phone.getByLabel("頁碼")), await onBar("percent", phone.getByLabel("讀到哪")),
    await onBar("more", phone.getByRole("button", { name: "更多動作" })),
    await onBar("side", phone.getByRole("button", { name: "被提到與畫線" })),
  ];
  const width = phone.viewportSize()!.width;
  for (const [i, item] of barItems.entries()) {
    if (item.left < 0 || item.right > width) throw new Error(`${item.name} is off the screen (${item.left}–${item.right})`);
    const next = barItems[i + 1];
    if (next && item.right > next.left + 0.5) throw new Error(`${item.name} runs into ${next.name}`);
  }
  const box = (await phone.locator(".epub-reader").boundingBox())!;
  const atStart = await where(phone);
  await phone.touchscreen.tap(box.x + box.width - 30, box.y + box.height / 2);
  await eventually(async () => (await where(phone)).fraction > atStart.fraction, true, "a tap at the right turns the page");
  const afterTap = await where(phone);
  await phone.touchscreen.tap(box.x + 30, box.y + box.height / 2);
  await eventually(async () => (await where(phone)).fraction < afterTap.fraction, true, "a tap at the left turns back");
  await phone.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await eventually(() => phone.locator(".book-bar").count(), 0, "a tap in the middle hides the bar");
  await phone.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await visible(phone.locator(".book-bar"));

  // a swipe: the page follows the finger, and once it is let go slides on to the next page, not a jump
  const beforeSwipe = await where(phone);
  const slid = await swipeAndWatch(phone, { x: box.x + box.width * 0.7, y: box.y + box.height / 2 }, { x: box.x + box.width * 0.45, y: box.y + box.height / 2 });
  await eventually(async () => (await where(phone)).fraction > beforeSwipe.fraction, true, "a swipe to the left turns the page");
  if (slid < 4) throw new Error(`the page jumped after the finger was let go (${slid} positions on the way), it should slide`);
  // the turns asked for (a tap) stay instant, and a swipe after them slides again
  const beforeTap = await where(phone);
  await phone.touchscreen.tap(box.x + box.width - 30, box.y + box.height / 2);
  await eventually(async () => (await where(phone)).fraction > beforeTap.fraction, true, "a tap turns after a swipe");
  const again = await swipeAndWatch(phone, { x: box.x + box.width * 0.3, y: box.y + box.height / 2 }, { x: box.x + box.width * 0.55, y: box.y + box.height / 2 });
  if (again < 4) throw new Error(`a swipe back after a tap jumped (${again} positions on the way)`);

  // a short, slow swipe (a fifth of the page, the finger resting before it lets go) is enough to turn the page;
  // a tiny one puts the page back
  const y = box.y + box.height / 2;
  const beforeShort = await where(phone);
  await swipeAndWatch(phone, { x: box.x + box.width * 0.6, y }, { x: box.x + box.width * 0.4, y }, { slow: true });
  await eventually(async () => (await where(phone)).fraction > beforeShort.fraction, true, "a short slow swipe turns the page");
  const afterShort = await where(phone);
  await swipeAndWatch(phone, { x: box.x + box.width * 0.4, y }, { x: box.x + box.width * 0.6, y }, { slow: true });
  await eventually(async () => (await where(phone)).fraction < afterShort.fraction, true, "a short slow swipe back turns back");
  const beforeTiny = await where(phone);
  await swipeAndWatch(phone, { x: box.x + box.width * 0.55, y }, { x: box.x + box.width * 0.5, y }, { slow: true });
  equal((await where(phone)).fraction, beforeTiny.fraction, "a tiny swipe puts the page back where it was");

  // highlights, in a book of their own (after the reader's book has been opened from the shelf)
  await highlights(h);
  // the book's pictures, opened large
  await pictures(h);
}

/**
 * a one-finger swipe through Chrome's touch input, and how many positions the pages take from the moment the finger
 * is let go until they stop: one or two when they jump to the page, many when they slide there
 */
async function swipeAndWatch(
  page: Page, from: { x: number; y: number }, to: { x: number; y: number }, { slow = false } = {},
) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  const steps = slow ? 20 : 6;
  for (let i = 1; i <= steps; i++) {
    const p = { x: from.x + ((to.x - from.x) * i) / steps, y: from.y };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [p] });
    await page.waitForTimeout(slow ? 40 : 16);
  }
  // resting: a last move that goes nowhere, so the finger has no speed when it lets go
  if (slow) {
    await page.waitForTimeout(300);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: to.x + 0.5, y: to.y }] });
  }
  await page.locator("foliate-view").evaluate((el) => {
    const pages = (el as View).renderer as unknown as { containerPosition: number };
    const seen: number[] = [];
    (window as unknown as { __slide: number[] }).__slide = seen;
    const start = performance.now();
    // left running: it watches while the finger is let go (no named function, the build would wrap it in __name)
    void (async () => {
      while (performance.now() - start < 800) {
        seen.push(Math.round(pages.containerPosition));
        await new Promise((r) => requestAnimationFrame(r));
      }
    })();
  });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  await page.waitForTimeout(900);
  const seen = await page.evaluate(() => (window as unknown as { __slide: number[] }).__slide);
  return new Set(seen).size;
}

interface MarkedView extends HTMLElement {
  lastLocation: { range: Range } | null;
  renderer?: HTMLElement & { getContents(): { doc: Document; overlayer?: { element: SVGElement } }[] };
}

const shownText = (page: Page) => page.locator("foliate-view").evaluate((el) => (el as MarkedView).lastLocation?.range?.toString() ?? "");
/** the chapter on the screen: its iframe (foliate-js keeps it in a closed shadow root, but it is a frame all the same) */
async function chapterFrame(page: Page, text: string): Promise<Frame> {
  let found: Frame | undefined;
  await eventually(async () => {
    for (const f of page.frames()) {
      if (f === page.mainFrame()) continue;
      if (await f.locator("p", { hasText: text }).count().catch(() => 0)) { found = f; return true; }
    }
    return false;
  }, true, `the chapter with ${text}`);
  return found!;
}
/** rectangles drawn over the book's text in a colour (foliate-js's overlay) */
const marks = (page: Page, color: string) => page.locator("foliate-view").evaluate((el, fill) => {
  // (nothing drawn while the book is still opening: no renderer yet)
  const svg = (el as MarkedView).renderer?.getContents()[0]?.overlayer?.element;
  return svg ? svg.querySelectorAll(`g[fill="${fill}"] rect`).length : 0;
}, color);
const PINK = "#ec4899";
const GREEN = "#22c55e";
const FOCUS = "#f97316";

/** highlights in an EPUB: sent to a space across two paragraphs, kept, recoloured, opened from a mention */
async function highlights(h: Harness) {
  const book = await uploadEbook(h, makeEpub({ title: "思考的藝術", chapters: defaultChapters(3, 12) }), { title: "思考的藝術" });
  const spaceId = await createSpace(h, "讀書會");
  const readTo = async () => ((await (await h.api(`/api/books/${book.id}`)).json()) as { progress?: { fraction: number } }).progress?.fraction ?? -1;
  const owner = await h.newPage({ loggedIn: true });
  const side = owner.getByRole("complementary", { name: "被提到與畫線" });
  const toc = owner.getByRole("complementary", { name: "目錄" });
  const chapter = async (n: number, text: string) => {
    if (!(await toc.isVisible())) await owner.getByRole("button", { name: "目錄" }).click();
    await toc.getByRole("button", { name: `第 ${n} 章` }).click();
    await eventually(async () => (await shownText(owner)).includes(text), true, `chapter ${n} is shown`);
  };

  // 1. in chapter 2, from the start of one paragraph to the end of the next: 送到 space under the selection asks
  // for a space and a colour, and makes the highlight as it sends it
  await owner.goto(`${h.baseUrl}/books/${book.id}`);
  await chapter(2, "段落標記2-3");
  const frame = await chapterFrame(owner, "段落標記2-3");
  const paragraph = async (text: string) => (await frame.locator("p", { hasText: text }).boundingBox())!;
  const from = await paragraph("段落標記2-3。");
  const to = await paragraph("段落標記2-4。");
  await owner.mouse.move(from.x + 1, from.y + 4);
  await owner.mouse.down();
  await owner.mouse.move(to.x + to.width / 2, to.y + to.height - 4, { steps: 5 });
  await owner.mouse.move(to.x + to.width - 1, to.y + to.height - 4, { steps: 3 });
  await owner.mouse.up();
  await owner.getByRole("toolbar", { name: "畫線" }).getByRole("button", { name: "送到…" }).click();
  const dialog = owner.getByRole("dialog", { name: "送到" });
  await dialog.getByRole("option", { name: "讀書會" }).waitFor({ state: "attached" });
  // two paragraphs, as the book has them
  const preview = (await dialog.locator(".quote-preview").textContent())!;
  if (!/段落標記2-3。\n\n.*段落標記2-4。$/s.test(preview)) throw new Error(`the quote as selected: ${JSON.stringify(preview)}`);
  await dialog.getByRole("radiogroup", { name: "畫線顏色" }).getByRole("radio", { name: "粉紅" }).click();
  await dialog.getByRole("button", { name: "送出" }).click();
  await visible(dialog.getByRole("status").filter({ hasText: "已送到「讀書會」" }));

  // a card quoting it, its source the book's name and chapter
  const items = await highlightsOf(h, book.id);
  equal(items.length, 1, "one highlight");
  const made = items[0]!.highlight;
  equal({ quote: made.quote, color: made.color, doc: made.doc, where: made.where, locator: made.locator?.kind },
    { quote: preview, color: "pink", doc: { kind: "book", id: book.id }, where: "第 2 章", locator: "epub" }, "the highlight");
  if (made.locator?.kind !== "epub" || !/^epubcfi\(.+\)$/.test(made.locator.cfi)) throw new Error(`its place: ${JSON.stringify(made.locator)}`);
  const elements = await getElements(h, spaceId);
  equal(elements.map((e) => [e.kind, e.cardId, e.text]), [["quote", made.id, `${preview}\n\n— [[${made.id}|思考的藝術 · 第 2 章]]`]], "the card");

  // 2. drawn in its colour over both paragraphs, and still after a page turned away and back
  await dialog.getByRole("button", { name: "完成" }).click();
  // (shut, it is in the page a moment longer with the focus in it, and a key pressed then does not turn the book's page)
  await gone(dialog);
  await eventually(async () => (await marks(owner, PINK)) >= 2, true, "drawn in pink over both paragraphs");
  await owner.evaluate("(() => {\n    const w = window; w.__log = [];\n    const t0 = performance.now(); const say = (m) => w.__log.push(Math.round(performance.now() - t0) + \" \" + m);\n    const v = document.querySelector(\"foliate-view\");\n    say(\"start page \" + v.renderer.page + \"/\" + v.renderer.pages + \" active \" + document.activeElement?.tagName);\n    v.renderer.addEventListener(\"relocate\", (e) => say(\"relocate \" + e.detail.reason + \" page \" + v.renderer.page));\n    window.addEventListener(\"keydown\", (e) => say(\"key \" + e.key + \" on \" + e.target?.tagName + \" prevented \" + e.defaultPrevented), true);\n    window.addEventListener(\"keydown\", (e) => say(\"key after \" + e.defaultPrevented));\n    for (const n of [\"next\", \"prev\", \"goTo\", \"scrollToAnchor\"]) { const f = v.renderer[n].bind(v.renderer); v.renderer[n] = (...a) => { say(n + \" \" + new Error().stack?.split(String.fromCharCode(10)).slice(2, 5).map((l) => l.trim().slice(0, 60)).join(\" < \")); return f(...a); }; }\n    const d = v.renderer.getContents()[0].doc;\n    d.addEventListener(\"selectionchange\", () => say(\"selectionchange \" + d.getSelection()?.type));\n    d.addEventListener(\"focusin\", (e) => say(\"focusin \" + e.target.tagName));\n  })()");
  await owner.keyboard.press("ArrowRight");
  try { await eventually(async () => (await shownText(owner)).includes("段落標記2-3"), false, "a page on"); }
  finally { console.log("DIAG", JSON.stringify(await owner.evaluate(() => (window as any).__log)), (await shownText(owner)).slice(-60).replace(/\n/g, " ")); }
  await owner.keyboard.press("ArrowLeft");
  await eventually(async () => (await shownText(owner)).includes("段落標記2-3"), true, "and back");
  await eventually(async () => (await marks(owner, PINK)) >= 2, true, "drawn after turning back");

  // 3. tapped, it has a menu: another colour changes it in the book (its cards following is scenario highlights')
  const again = await chapterFrame(owner, "段落標記2-3");
  const p = (await again.locator("p", { hasText: "段落標記2-3。" }).boundingBox())!;
  await owner.mouse.click(p.x + p.width / 2, p.y + 6);
  const tapped = owner.getByRole("toolbar", { name: "這段畫線" });
  equal(await tapped.getByRole("button", { name: "粉紅" }).getAttribute("aria-pressed"), "true", "its colour is pressed");
  await tapped.getByRole("button", { name: "綠" }).click();
  await gone(tapped);
  await eventually(async () => (await marks(owner, GREEN)) >= 2, true, "drawn in green");
  equal(await marks(owner, PINK), 0, "no longer pink");
  await eventually(async () => (await highlightsOf(h, book.id))[0]!.highlight.color, "green", "saved green");

  // the book's 被提到 has the card
  if (!(await side.isVisible())) await owner.getByRole("button", { name: "被提到與畫線" }).click();
  await side.getByRole("tab", { name: "被提到 1" }).click();
  await visible(side.getByText("讀書會"));
  if (process.env.E2E_SHOTS) await owner.screenshot({ path: `${process.env.E2E_SHOTS}/book-columns.png` });

  // 4. read on to chapter 3; from the space, the card's mention opens the book at the highlight and shows which it is
  await chapter(3, "段落標記3-1");
  await owner.goto(`${h.baseUrl}/s/${spaceId}`);
  // (its link once the mention is looked up: a click before that has nowhere to go yet)
  await owner.locator("a.mention-highlight", { hasText: "思考的藝術 · 第 2 章" }).click();
  await owner.waitForURL(`**/books/${book.id}*`);
  // (the blink is over in a second or so: looked for first, as soon as the chapter is drawn)
  await eventually(async () => (await marks(owner, FOCUS)) > 0, true, "it blinks");
  await eventually(async () => (await shownText(owner)).includes("段落標記2-3"), true, "opened at the highlight");
  await eventually(async () => (await marks(owner, GREEN)) >= 2, true, "then shows its colour");
  // the address no longer asks for it: coming back opens the book where it was left
  equal(new URL(owner.url()).search, "", "?at= is dropped once the book is open");

  // a look at the highlight leaves where the book is read as it was: it opens again in chapter 3
  await owner.waitForTimeout(3500);
  await owner.reload();
  await eventually(async () => (await shownText(owner)).includes("段落標記3-1"), true, "a look at the highlight leaves the book where it was read");
  const left = await readTo();
  if (!(left > 0.66)) throw new Error(`where the book is read: ${left}`);
  // reading on from the highlight (a page back, into chapter 1) is kept
  await owner.goto(`${h.baseUrl}/s/${spaceId}`);
  await owner.locator("a.mention-highlight", { hasText: "思考的藝術 · 第 2 章" }).click();
  await eventually(async () => (await shownText(owner)).includes("段落標記2-3"), true, "opened at the highlight again");
  await owner.keyboard.press("ArrowLeft");
  await eventually(async () => (await shownText(owner)).includes("段落標記1-"), true, "a page back, at the end of chapter 1");
  await owner.goto(`${h.baseUrl}/books`);
  await eventually(async () => (await readTo()) < 0.66, true, "the page read from the highlight is kept");
}

/** a picture in an EPUB: a click opens it over the whole screen, Escape, a click beside it or ✕ puts it away */
async function pictures(h: Harness) {
  const png = (width: number, height: number, background: string) => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
  const book = await uploadEbook(h, makeEpub({
    title: "有圖的書", salt: "pictures", chapters: defaultChapters(2, 30),
    figures: [
      { image: await png(2400, 1200, "#1971c2"), caption: "圖 1-1 測試用的圖", alt: "藍色的方塊" },
      { image: await png(200, 60, "#2f9e44"), alt: "到第 2 章", link: "ch2.xhtml" },
    ],
  }), { title: "有圖的書" });
  const CAPTION = "圖 1-1 測試用的圖";

  const owner = await h.newPage({ loggedIn: true });
  await owner.goto(`${h.baseUrl}/books/${book.id}`);
  await shown(owner, "第 1 章第 1 段", "the book with pictures opens at its start");
  const frame = await chapterFrame(owner, "段落標記1-1");
  const figure = frame.locator("figure img").first();
  await visible(figure);
  equal(await figure.evaluate((img) => getComputedStyle(img).cursor), "zoom-in", "the pointer over a picture is a magnifier");

  const zoom = owner.getByRole("dialog", { name: CAPTION });
  const open = async (what: string) => {
    await figure.click();
    await visible(zoom);
    await eventually(() => zoom.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth), 2400, `${what}: the picture itself, loaded`);
  };
  // a click opens the picture large, with its caption, and leaves the page where it was
  const before = await where(owner);
  await open("a click");
  await visible(zoom.getByText(CAPTION));
  // loaded, it is laid out as a square until the page has read its proportions: a busy machine shows that moment
  const viewport = owner.viewportSize()!;
  await eventually(async () => {
    const box = (await zoom.locator("img").boundingBox())!;
    return box.width > viewport.width * 0.6 || box.height > viewport.height * 0.6 ? "large" : `${box.width}×${box.height}`;
  }, "large", "the picture is shown large");
  if (process.env.E2E_SHOTS) await owner.screenshot({ path: `${process.env.E2E_SHOTS}/epub-picture.png` });
  equal((await where(owner)).text, before.text, "the page did not turn");

  // Escape, a click beside the picture and ✕ each put it away, on the same page (a key there turns no page)
  await owner.keyboard.press("ArrowRight");
  await owner.keyboard.press("Escape");
  await gone(zoom);
  equal((await where(owner)).text, before.text, "Escape: the same page, and → while it was open turned none");
  await open("again");
  await owner.mouse.click(8, viewport.height - 8);
  await gone(zoom);
  equal((await where(owner)).text, before.text, "a click beside it: the same page");
  await open("once more");
  await zoom.getByRole("button", { name: "關閉" }).click();
  await gone(zoom);
  equal((await where(owner)).text, before.text, "✕: the same page");

  // a click on the picture shows it at its own size, to scroll and drag about; another fits it to the screen again
  await open("to see it at its own size");
  const actual = zoom.getByRole("button", { name: "原始大小" });
  // the button comes once the picture is laid out fitted: measured before that, it is still smaller
  await visible(actual);
  const fitted = (await zoom.locator("img").boundingBox())!;
  equal(await actual.getAttribute("aria-pressed"), "false", "fitted to the screen at first");
  await zoom.locator("img").click({ position: { x: fitted.width * 0.75, y: fitted.height * 0.75 } });
  await eventually(async () => Math.round((await zoom.locator("img").boundingBox())!.width), 2400, "a click: its own size");
  equal(await actual.getAttribute("aria-pressed"), "true", "the button says so");
  const scrolled = await zoom.evaluate((d) => ({ left: d.scrollLeft, top: d.scrollTop, wide: d.scrollWidth > d.clientWidth }));
  if (!scrolled.wide || scrolled.left <= 0) throw new Error(`at its own size the picture scrolls, from where it was clicked: ${JSON.stringify(scrolled)}`);
  if (process.env.E2E_SHOTS) await owner.screenshot({ path: `${process.env.E2E_SHOTS}/epub-picture-actual.png` });
  // a drag moves it about, and is not a click
  const mid = { x: viewport.width / 2, y: viewport.height / 2 };
  await owner.mouse.move(mid.x, mid.y);
  await owner.mouse.down();
  await owner.mouse.move(mid.x + 200, mid.y + 100, { steps: 6 });
  await owner.mouse.up();
  const dragged = await zoom.evaluate((d) => ({ left: d.scrollLeft, top: d.scrollTop }));
  if (!(dragged.left < scrolled.left - 150)) throw new Error(`a drag to the right shows more of the left: ${JSON.stringify({ scrolled, dragged })}`);
  equal(Math.round((await zoom.locator("img").boundingBox())!.width), 2400, "a drag leaves it at its own size");
  await zoom.locator("img").click();
  await eventually(async () => Math.round((await zoom.locator("img").boundingBox())!.width), Math.round(fitted.width), "another click: fitted again");
  await actual.click();
  await eventually(async () => Math.round((await zoom.locator("img").boundingBox())!.width), 2400, "the button: its own size");
  await owner.keyboard.press("Escape");
  await gone(zoom);

  // words selected by dragging across onto the picture are a selection, not a click on it
  const first = frame.locator("p", { hasText: "段落標記1-1。" });
  const from = (await first.boundingBox())!;
  const to = (await figure.boundingBox())!;
  await owner.mouse.move(from.x + 4, from.y + from.height / 2);
  await owner.mouse.down();
  await owner.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await owner.mouse.up();
  await owner.waitForTimeout(400);
  equal(await zoom.count(), 0, "a drag onto the picture opens nothing");
  await owner.keyboard.press("Escape");
  await frame.evaluate(() => document.getSelection()?.removeAllRanges());

  // a picture that is a link goes where it leads
  await frame.locator("a img").click();
  await shown(owner, "第 2 章第 1 段", "the picture's link leads to chapter 2");
  equal(await zoom.count(), 0, "and opens nothing");

  // on a phone, a tap opens it and leaves the bar as it was; a tap beside it puts it away
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(`${h.baseUrl}/books/${book.id}`);
  await shown(phone, "第", "the phone opens the book");
  await phone.locator("foliate-view").evaluate((el) => (el as View).goTo(0));
  await shown(phone, "第 1 章第 1 段", "the phone at chapter 1");
  const phoneFrame = await chapterFrame(phone, "段落標記1-1");
  const onPhone = phoneFrame.locator("figure img").first();
  await eventually(async () => (await onPhone.boundingBox().catch(() => null)) !== null, true, "the picture on the phone's page");
  await visible(phone.locator(".book-bar"));
  const phoneBefore = await where(phone);
  const pic = (await onPhone.boundingBox())!;
  await phone.touchscreen.tap(pic.x + pic.width / 2, pic.y + pic.height / 2);
  const phoneZoom = phone.getByRole("dialog", { name: CAPTION });
  await visible(phoneZoom);
  if (process.env.E2E_SHOTS) await phone.screenshot({ path: `${process.env.E2E_SHOTS}/epub-picture-phone.png` });
  const size = phone.viewportSize()!;
  // two fingers spread apart make it larger, one finger then moves it about; a tap on it leaves it open
  const small = (await phoneZoom.locator("img").boundingBox())!;
  const centre = { x: small.x + small.width / 2, y: small.y + small.height / 2 };
  await pinch(phone, centre, 40, 160);
  const large = (await phoneZoom.locator("img").boundingBox())!;
  if (!(large.width > small.width * 2.5)) throw new Error(`a pinch makes the picture larger: ${small.width} → ${large.width}`);
  if (process.env.E2E_SHOTS) await phone.screenshot({ path: `${process.env.E2E_SHOTS}/epub-picture-pinch.png` });
  await swipeAndWatch(phone, centre, { x: centre.x + 80, y: centre.y });
  const moved = (await phoneZoom.locator("img").boundingBox())!;
  if (!(moved.x > large.x + 40)) throw new Error(`one finger moves it: ${large.x} → ${moved.x}`);
  await phone.touchscreen.tap(centre.x, centre.y);
  await phone.waitForTimeout(300);
  await visible(phoneZoom);
  // fingers pinched together bring it back to the screen's size
  await pinch(phone, centre, 160, 20);
  await eventually(async () => Math.round((await phoneZoom.locator("img").boundingBox())!.width), Math.round(small.width), "pinched back: fitted again");
  await phone.touchscreen.tap(size.width / 2, size.height - 12);
  await gone(phoneZoom);
  await visible(phone.locator(".book-bar"));
  equal((await where(phone)).text, phoneBefore.text, "the phone's page did not turn");
}

/** two fingers on either side of a point, from apart by a px to apart by b px, through Chrome's touch input */
async function pinch(page: Page, at: { x: number; y: number }, a: number, b: number) {
  const cdp = await page.context().newCDPSession(page);
  const points = (gap: number) => [{ x: at.x - gap / 2, y: at.y, id: 1 }, { x: at.x + gap / 2, y: at.y, id: 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(a) });
  for (let i = 1; i <= 10; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(a + ((b - a) * i) / 10) });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  await page.waitForTimeout(200);
}
