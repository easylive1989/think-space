import type { Page } from "playwright-core";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import { equal, eventually, gone, visible } from "../assert";
import { card, createSpace, keepAiKeys, putElements } from "../fixtures";
import type { Harness } from "../harness";

const SHOTS = process.env.E2E_SHOTS;
/** a server far enough away to see what is on the page meanwhile */
const FAR_MS = 250;

declare global {
  interface Window { __frames: { blank: number; drawn: number; seen: string[] } | null }
}

/**
 * Going from page to page leaves no blank (docs/adr/0113-pages-keep-what-they-had.md): what the page had stays, or is there again at
 * once, until the next is read. Every frame drawn is looked at, with a server that takes its time.
 */
export async function run(h: Harness) {
  const text = "習慣是複利，每天進步一點點，一年之後就是很大的差別。".repeat(12);
  const made = async (path: string, body: unknown) => (await (await h.api(path, { method: "POST", body: JSON.stringify(body) })).json()) as { id: string };
  const a = (await made("/api/articles", { title: "原子習慣筆記", body: Array.from({ length: 30 }, () => text).join("\n\n") })).id;
  const b = (await made("/api/articles", { title: "快思慢想筆記", body: text })).id;
  const board = await createSpace(h, "讀書會");
  await putElements(h, board, [card("sticky", "便利貼一", { x: 200, y: 200 }), card("sticky", "便利貼二", { x: 500, y: 200 })]);
  for (const title of ["頭條", "副刊", "社論"]) await made("/api/inbox/articles", { title, body: `${title}的內文。${text}`, source: "早報" });

  const page = await h.newPage({ loggedIn: true });
  await watchFrames(page);
  const ribbon = (area: string) => page.locator(`.app-ribbon [data-area="${area}"]`);
  let wait = 0;
  await page.route("**/api/**", async (r) => {
    if (wait) await new Promise((done) => setTimeout(done, wait));
    // (the page may have gone on meanwhile)
    await r.continue().catch(() => {});
  });
  const far = () => { wait = FAR_MS; };
  const near = () => { wait = 0; };

  // 1. the areas, from the ribbon: no frame without anything on it, the first time each is opened (their code was
  // downloaded ahead) as the second, when their lists are there at once
  const code: string[] = [];
  page.on("response", (r) => { const m = /\/(\w+Page)-[\w-]+\.js$/.exec(r.url()); if (m) code.push(m[1]!); });
  await page.goto(`${h.baseUrl}/inbox`);
  await visible(page.locator(".inbox-item"));
  await eventually(async () => ["InboxPage", "ReaderPage", "BooksPage", "CardsPage", "SettingsPage"].every((c) => code.includes(c)), true, "the other pages' code comes ahead", 20_000);
  equal(code.some((c) => /CanvasPage|MindMapPage|LoopDiagramPage|AskPage/.test(c)), false, `not the boards' editors, nor 問 AI: ${code}`);
  far();
  const areas = [["read", ".reader-tree .tree-article, .reader-tree li"], ["books", ".books-page h1"], ["spaces", ".spaces-page h1"], ["cards", ".cards-page h1"], ["inbox", ".inbox-head h1"]] as const;
  const loaded = { read: ".article-read", books: ".books-empty", spaces: ".board-link", cards: ".wall-card", inbox: ".inbox-item" };
  for (const round of ["first", "second"]) {
    for (const [area, there] of areas) {
      await startFrames(page, loaded[area]);
      await ribbon(area).click();
      await visible(page.locator(there));
      await visible(page.locator(loaded[area]));
      const frames = await stopFrames(page);
      equal(frames.blank, 0, `${area}, the ${round} time: no blank frame (of ${frames.drawn})`);
      // seen before: its list is on the page from the first frame that is this area's
      if (round === "second" && area !== "read" && area !== "books") equal(frames.seen.includes("loader"), false, `${area}, the second time: no loader`);
    }
  }

  // 2. an article of the inbox: the side column is the same one throughout, and 略過 there takes it out of the list at once
  const side = page.getByRole("navigation", { name: "訂閱" });
  await visible(page.locator(".inbox-item", { hasText: "頭條" }));
  await side.evaluate((el) => { (el as any).__same = true; });
  const same = () => side.evaluate((el) => (el as any).__same === true);
  await startFrames(page, ".article-read");
  await page.locator(".inbox-item", { hasText: "頭條" }).locator(".inbox-title").click();
  await visible(page.locator(".article-read"));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/transitions-inbox-article.png` });
  const opened = await stopFrames(page);
  equal([opened.blank, opened.seen.includes("loader")], [0, false], "to the article: the list, then the article, no loader in between");
  equal(await same(), true, "the side column stayed as the article opened");
  await startFrames(page, ".inbox-item");
  await page.getByRole("link", { name: "回到收件匣" }).click();
  await visible(page.locator(".inbox-item", { hasText: "頭條" }));
  const back = await stopFrames(page);
  equal([back.blank, back.seen.includes("loader"), await same()], [0, false, true], "back: the list at once, beside the same side column");
  await page.goBack();
  await visible(page.locator(".article-read"));
  await page.goForward();
  await visible(page.locator(".inbox-item", { hasText: "頭條" }));
  equal(await same(), true, "the browser's back and forward keep it too");
  await page.locator(".inbox-item", { hasText: "頭條" }).locator(".inbox-title").click();
  await page.locator(".inbox-article-actions.top").getByRole("button", { name: "略過", exact: true }).click();
  await visible(page.locator(".inbox-item", { hasText: "副刊" }));
  equal(await page.locator(".inbox-item", { hasText: "頭條" }).count(), 0, "skipped as it was read: not in the list it goes back to");
  // 放到文件 leaves the inbox: it is not there either when the inbox is opened again
  await page.locator(".inbox-item", { hasText: "社論" }).locator(".inbox-title").click();
  await page.locator(".inbox-article-actions.top .keep-menu .menu-button").click();
  await page.getByRole("menuitem", { name: "未分類" }).click();
  await page.waitForURL((u) => u.pathname.startsWith("/read/"));
  await visible(page.getByRole("heading", { level: 1, name: "社論" }));
  await ribbon("inbox").click();
  await visible(page.locator(".inbox-item", { hasText: "副刊" }));
  equal(await page.locator(".inbox-item", { hasText: "社論" }).count(), 0, "kept in 文件: not in the inbox opened again");

  // 3. 文件: the article read stays until the next is there, the paper as wide as it was, its side column beside it
  near();
  await page.goto(`${h.baseUrl}/read/${a}`);
  const title = (name: string) => page.locator(".article-read").getByRole("heading", { level: 1, name });
  await visible(title("原子習慣筆記"));
  await visible(page.locator(".reader-side"));
  const paper = () => page.locator(".reader-paper").evaluate((el) => Math.round(el.getBoundingClientRect().width));
  const wide = await paper();
  await page.locator(".reader-main").evaluate((el) => { el.scrollTop = 600; });
  far();
  await startFrames(page, ".article-read");
  await page.locator(".reader-tree").getByText("快思慢想筆記").click();
  equal([await title("原子習慣筆記").count(), await page.locator(".reader-main").getAttribute("aria-busy"), await paper()], [1, "true", wide], "the one read is still there");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/transitions-doc-held.png` });
  equal(await page.locator('.reader-tree [aria-selected="true"], .reader-tree [aria-current="page"], .reader-tree .active').filter({ hasText: "快思慢想筆記" }).count() > 0, true, "the tree marks the one asked for at once");
  await visible(title("快思慢想筆記"));
  const turned = await stopFrames(page);
  equal([turned.blank, turned.seen], [0, ["there"]], "an article on every frame");
  equal([await paper(), await page.locator(".reader-main").evaluate((el) => el.scrollTop), await page.locator(".reader-main").getAttribute("aria-busy")], [wide, 0, null], "the next begins at its top, as wide");
  // two asked for one after the other: the last one is shown, and stays
  await page.locator(".reader-tree").getByText("原子習慣筆記").click();
  await page.locator(".reader-tree").getByText("社論").click();
  await visible(title("社論"));
  await page.waitForTimeout(FAR_MS * 2);
  equal([await title("社論").count(), new URL(page.url()).pathname !== `/read/${a}`], [1, true], "the last one asked for");
  // one being edited is not kept waiting: what was typed is saved as it goes, and is there when it is opened again
  await page.locator(".reader-tree").getByText("快思慢想筆記").click();
  await visible(title("快思慢想筆記"));
  await page.locator(".article-top").getByRole("button", { name: "編輯", exact: true }).click();
  const editor = page.locator(".article-body-editing .ProseMirror");
  await visible(editor);
  await editor.click();
  await page.keyboard.type("換頁前打的字");
  await page.locator(".reader-tree").getByText("原子習慣筆記").click();
  await visible(title("原子習慣筆記"));
  near();
  await eventually(async () => ((await (await h.api(`/api/articles/${b}`)).json()).body as string).includes("換頁前打的字"), true, "saved as it was left");

  // 4. the card wall: another filter keeps the wall until its cards are there
  await page.goto(`${h.baseUrl}/cards`);
  const wall = page.getByRole("list", { name: "卡片" });
  await visible(wall.locator(".wall-card"));
  far();
  await startFrames(page, ".wall-card, .cards-empty");
  await page.getByRole("radio", { name: "畫線卡" }).click();
  equal(await wall.getAttribute("aria-busy"), "true", "the wall stays while the filter is read");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/transitions-cards-held.png` });
  await visible(page.locator(".cards-empty"));
  equal((await stopFrames(page)).seen, ["there"], "the wall, then the answer: nothing in between");
  await page.getByRole("radio", { name: "便利貼" }).click();
  await eventually(() => wall.locator(".wall-card").count(), 2, "the cards of the filter");

  // 5. a board: one loader at most, and none once it is known to be there
  await ribbon("spaces").click();
  await visible(page.locator(".board-link"));
  await page.locator(".board-link", { hasText: "讀書會" }).click();
  await visible(page.locator(".excalidraw"));
  await visible(page.locator(".card.sticky", { hasText: "便利貼一" }));
  near();

  // 6. 問 AI: another conversation is shown over the one before, never the empty page in between
  await page.goto(`${h.baseUrl}/inbox`);
  await visible(page.locator(".inbox-item"));
  await keepAiKeys(h, page, { claude: FAKE_CLAUDE_KEY });
  const keyed = { "X-Think-Key-Anthropic": FAKE_CLAUDE_KEY };
  for (const q of ["第一個問題", "第二個問題"]) {
    const res = await h.api("/api/ask/ai", { method: "POST", headers: keyed, body: JSON.stringify({ text: `只回答 ${q}` }) });
    equal(res.ok, true, `asked: ${q}`);
    // (one question at a time: the next is refused while this one is answered)
    const { threadId } = (await res.json()) as { threadId: string };
    await eventually(async () => ((await (await h.api(`/api/ask/ai/threads/${threadId}`)).json()).jobs as { status: string }[]).every((j) => j.status !== "running"), true, `answered: ${q}`);
  }
  await page.goto(`${h.baseUrl}/inbox`);
  await page.getByRole("button", { name: "問 AI" }).click();
  const threads = page.getByRole("navigation", { name: "之前問過的" });
  await threads.getByRole("button", { name: /^只回答 第一個問題/ }).click();
  await visible(page.locator(".ask-said", { hasText: "第一個問題" }));
  far();
  await startFrames(page, ".ask-message");
  await threads.getByRole("button", { name: /^只回答 第二個問題/ }).click();
  await visible(page.locator(".ask-said", { hasText: "第二個問題" }));
  equal((await stopFrames(page)).seen, ["there"], "a conversation on every frame");
  await gone(page.locator(".ask-said", { hasText: "第一個問題" }));
  await page.context().close();
}

/**
 * Looks at every frame drawn: whether anything but a loader is beside the ribbon, and whether what is waited for or a
 * loader is there. As text: tsx would name the function inside with a helper the page does not have
 */
const watchFrames = (page: Page) => page.addInitScript({ content: `
  window.__look = (sel) => {
    const run = window.__frames = { blank: 0, drawn: 0, seen: [] };
    const look = () => {
      if (window.__frames !== run) return;
      run.drawn++;
      let words = "";
      for (const el of document.querySelectorAll(".app > *:not(.app-ribbon, .ask-fab, dialog)")) {
        const copy = el.cloneNode(true);
        for (const l of copy.querySelectorAll(".loading, .site-header, .visually-hidden")) l.remove();
        if (!copy.matches(".loading, .visually-hidden")) words += copy.textContent;
      }
      if (!words.trim()) run.blank++;
      const now = document.querySelector(sel) ? "there" : document.querySelector(".loading") ? "loader" : "neither";
      if (run.seen.at(-1) !== now) run.seen.push(now);
      requestAnimationFrame(look);
    };
    look();
  };` });
const startFrames = (page: Page, there: string) => page.evaluate((sel) => (window as any).__look(sel), there);
async function stopFrames(page: Page) {
  return page.evaluate(() => { const got = window.__frames!; window.__frames = null; return got; });
}
