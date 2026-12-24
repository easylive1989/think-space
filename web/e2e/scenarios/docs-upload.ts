import type { Page } from "playwright-core";
import { equal, eventually, gone, visible } from "../assert";
import { makePdf } from "../book-fixtures";
import { FAKE_CLAUDE_KEY } from "../fake-claude";
import type { Harness } from "../harness";

/**
 * 文件裡上傳 PDF 與 HTML (2026-12-05, docs/superpowers/specs/2026-12-05-docs-upload-design.md): an HTML page or a PDF
 * chosen in the tree (or dropped on a folder) becomes an article of that folder. An HTML page is shown without
 * running anything in it; a PDF is read in pdf.js, its words searched and asked about, where it was left kept.
 * Chinese file names and Chinese words throughout.
 */
export async function run(h: Harness) {
  const json = async (path: string, init?: RequestInit) => (await h.api(path, init)).json();
  const folder = async (name: string) => (await json("/api/folders", { method: "POST", body: JSON.stringify({ name }) })).id as string;
  const research = await folder("研究");
  const reports = await folder("報告");
  const titles = async () => ((await json("/api/articles")) as { title: string; folderId?: string; format?: string; id: string }[]);

  const owner = await h.newPage({ loggedIn: true });
  const tree = owner.locator(".reader-tree");
  const notice = owner.locator(".reader-notice");
  /** 新增 ▾ › 上傳 PDF 或 HTML… (or a folder's ⋯), and the files chosen in the picker */
  const choose = async (files: { name: string; mimeType: string; buffer: Buffer }[], inFolder?: string) => {
    const picker = owner.waitForEvent("filechooser");
    picker.catch(() => {});
    if (inFolder) {
      await tree.locator(".tree-row", { hasText: inFolder }).first().hover();
      await tree.getByRole("button", { name: `${inFolder} 的選單`, exact: true }).click();
    } else {
      await tree.getByRole("button", { name: "新增" }).click();
    }
    await owner.getByRole("menuitem", { name: "上傳 PDF 或 HTML…" }).click();
    await (await picker).setFiles(files);
  };

  await owner.goto(`${h.baseUrl}/read`);
  await visible(tree.getByRole("button", { name: "新增" }));

  // 1. an HTML page with a script, an onclick and a style: in 未分類, named by its <title>, its style kept, nothing run
  const page = `<!doctype html><html><head><title>颱風季的觀察筆記</title>
    <style>h1 { color: rgb(138, 28, 28); }</style></head>
    <body><h1>颱風季</h1><p onclick="window.top.__ran = 'click'">今年的颱風特別多，暴雨帶來土石流。</p>
    <script>window.top.__ran = "script"; document.title = "被改掉了";</script></body></html>`;
  await choose([{ name: "颱風筆記.html", mimeType: "text/html", buffer: Buffer.from(page) }]);
  await visible(notice.filter({ hasText: "已上傳 1 個檔案" }));
  await eventually(async () => (await titles()).find((a) => a.title === "颱風季的觀察筆記")?.format, "html", "an HTML article, named by its <title>");
  const typhoon = (await titles()).find((a) => a.title === "颱風季的觀察筆記")!;
  equal(typhoon.folderId, undefined, "in 未分類");
  await owner.waitForURL(`**/read/${typhoon.id}`);
  const frame = owner.frameLocator(".article-html iframe");
  await visible(frame.getByRole("heading", { name: "颱風季" }));
  equal(await frame.locator("h1").evaluate((el) => getComputedStyle(el).color), "rgb(138, 28, 28)", "its style is kept");
  await frame.getByText("今年的颱風特別多").click();
  equal(await owner.evaluate(() => (window as unknown as { __ran?: string }).__ran ?? null), null, "nothing in it ran");

  // 2. a folder's ⋯ uploads into it; files dragged from the desktop onto another folder go into that one
  await choose([{ name: "地震報告.html", mimeType: "text/html", buffer: Buffer.from("<p>花蓮地震的餘震紀錄。</p>") }], "研究");
  await eventually(async () => (await titles()).find((a) => a.title === "地震報告")?.folderId, research, "into 研究, named by its file");
  const dragged = await owner.evaluateHandle(() => {
    const d = new DataTransfer();
    d.items.add(new File(["<title>拖進來的頁面</title><p>乾旱與水庫的蓄水率。</p>"], "拖進來.html", { type: "text/html" }));
    return d;
  });
  const target = tree.locator(".tree-name", { hasText: /^報告$/ }).locator("xpath=ancestor::li[1]");
  await target.dispatchEvent("dragover", { dataTransfer: dragged });
  await target.dispatchEvent("drop", { dataTransfer: dragged });
  await eventually(async () => (await titles()).find((a) => a.title === "拖進來的頁面")?.folderId, reports, "dropped on 報告: into it");

  // 3. its Chinese words are searched
  const found = async (q: string) => ((await json(`/api/search?q=${encodeURIComponent(q)}`)).articles as { article: { id: string } }[]).map((a) => a.article.id);
  equal((await found("土石流")).includes(typhoon.id), true, "an HTML article's words are searched");

  // 4. a .txt or one too large: told why, nothing made
  const before = (await titles()).length;
  await choose([
    { name: "筆記.txt", mimeType: "text/plain", buffer: Buffer.from("只是文字") },
    { name: "太大的頁面.html", mimeType: "text/html", buffer: Buffer.alloc(9 * 1024 * 1024, 0x61) },
  ]);
  await visible(notice.filter({ hasText: "沒有上傳「筆記.txt」：只能上傳 PDF 或 HTML 檔" }));
  await visible(notice.filter({ hasText: "沒有上傳「太大的頁面.html」：檔案太大" }));
  equal((await titles()).length, before, "nothing made");

  // 5. a PDF of Chinese words: the tree's PDF icon, its title, its first page drawn, scrolled, found with Ctrl+F, its outline
  const lecture = makePdf({
    pages: 4, title: "認知心理學講義",
    outline: [{ title: "第一章 注意力", page: 1 }, { title: "第三章 記憶", page: 3 }],
  });
  await choose([{ name: "講義.pdf", mimeType: "application/pdf", buffer: lecture }]);
  await eventually(async () => (await titles()).find((a) => a.title === "認知心理學講義")?.format, "pdf", "a PDF article, named by the PDF's own title");
  const pdf = (await titles()).find((a) => a.title === "認知心理學講義")!;
  await owner.waitForURL(`**/read/${pdf.id}`);
  await visible(tree.locator(`[aria-selected="true"] .tree-icon[data-kind="pdf"]`));
  await visible(owner.locator('.pdf-article-view .page[data-page-number="1"] .textLayer span', { hasText: "標記1" }));
  // the whole page is its reader (2026-12-20, Paul's ask): no title over it nor a frame round it; its name at the end of
  // the bar's folders, its pages in its own bar, the PDF as wide and as tall as the article's column, one scroll bar
  const read = owner.locator(".pdf-article");
  await visible(owner.locator(".article-top .article-path", { hasText: "認知心理學講義" }));
  equal(await owner.locator(".reader-main .article-title").count(), 0, "no title over the PDF");
  await visible(read.locator(".pdf-article-bar", { hasText: "/ 4" }));
  await visible(read.locator(".pdf-article-bar .pdf-article-meta", { hasText: "還沒被提到" }));
  await eventually(() => owner.evaluate(() => {
    const main = document.querySelector<HTMLElement>(".reader-main")!.getBoundingClientRect();
    const view = document.querySelector<HTMLElement>(".pdf-article-view")!.getBoundingClientRect();
    const scroller = document.querySelector<HTMLElement>(".reader-main")!;
    return Math.abs(view.width - main.width) <= 2 && Math.abs(view.bottom - main.bottom) <= 2 && scroller.scrollHeight <= scroller.clientHeight + 1;
  }), true, "the PDF fills the article's column, and only it scrolls");
  equal(await read.getByRole("button", { name: "摘要" }).count(), 0, "no 摘要 while it has none");
  if (process.env.E2E_SHOTS) await owner.screenshot({ path: `${process.env.E2E_SHOTS}/docs-upload-pdf.png` });
  await owner.keyboard.press("Control+f");
  const findBox = owner.getByRole("searchbox", { name: "在 PDF 裡搜尋" });
  await visible(findBox);
  await findBox.fill("標記3");
  await eventually(async () => (await owner.locator(".book-find-count").textContent())?.trim(), "1 / 1", "found in the PDF");
  await findBox.press("Escape");
  const side = owner.getByRole("complementary", { name: "連結、畫線與大綱" });
  await side.getByRole("tab", { name: "大綱" }).click();
  await side.getByRole("button", { name: "第三章 記憶" }).click();
  await eventually(() => topPage(owner), 3, "its outline goes to the page");

  // 6. searched by its Chinese words: the result opens it
  const words = await json(`/api/articles/${pdf.id}`);
  equal(words.body.includes("標記2"), true, "its words are its body");
  equal((await found("標記2")).includes(pdf.id), true, "searched by its words");
  await owner.goto(`${h.baseUrl}/read/${typhoon.id}`);
  await owner.getByRole("navigation", { name: "功能列" }).getByRole("button", { name: "搜尋" }).click();
  const search = owner.getByRole("dialog", { name: "搜尋" });
  await search.getByRole("searchbox", { name: "搜尋", exact: true }).fill("標記2");
  await search.getByText("認知心理學講義").first().click();
  await owner.waitForURL(`**/read/${pdf.id}`);

  // 7. the same PDF again: already there, that one opened, no second
  const count = (await titles()).length;
  await choose([{ name: "講義（副本）.pdf", mimeType: "application/pdf", buffer: lecture }], "研究");
  await visible(notice.filter({ hasText: "這個 PDF 已經在文件裡了：《認知心理學講義》" }));
  equal((await titles()).length, count, "no second article");

  // 8. scrolled to page 2 and reloaded: back at page 2 (kept on the server; it was left at page 3 by its outline)
  await owner.goto(`${h.baseUrl}/read/${pdf.id}`);
  await eventually(() => topPage(owner), 3, "opened where it was left");
  await owner.getByLabel("頁碼").fill("2");
  await owner.getByLabel("頁碼").press("Enter");
  await eventually(() => topPage(owner), 2, "on page 2");
  await eventually(async () => (await json(`/api/articles/${pdf.id}`)).pdfPlace?.page, 2, "kept on the server");
  await owner.reload();
  await eventually(() => topPage(owner), 2, "opened at page 2 again");

  // 9. renamed, moved, deleted into the trash and restored; deleted for good, its file is gone
  await owner.getByRole("button", { name: "更多動作" }).click();
  await owner.getByRole("menuitem", { name: "改標題…" }).click();
  const rename = owner.getByRole("dialog", { name: "改標題…" });
  await rename.getByLabel("標題").fill("認知心理學（期中）");
  await rename.getByRole("button", { name: "儲存" }).click();
  await gone(rename);
  await visible(owner.locator(".article-top .article-path", { hasText: "認知心理學（期中）" }));
  equal((await h.api(`/api/articles/${pdf.id}`, { method: "PATCH", body: JSON.stringify({ folderId: reports }) })).status, 200, "moved");
  const pdfId = (await json(`/api/articles/${pdf.id}`)).pdfId as string;
  equal((await h.api(`/api/pdfs/${pdfId}`)).status, 200, "its file is there");

  // 10. a card of it on a board shows its first words; mentioned in a note, its 被提到 lists the note
  const [summary] = (await json(`/api/elements/lookup?ids=${pdf.id}`)) as { excerpt?: string }[];
  equal(/^第 ?1 ?頁/.test(summary?.excerpt ?? ""), true, `its card's words are the PDF's first (${summary?.excerpt})`);
  const note = await json("/api/articles", { method: "POST", body: JSON.stringify({ title: "讀書心得", body: `見 [[${pdf.id}|講義]]。` }) });
  const rel = await json(`/api/articles/${pdf.id}/relations`);
  equal(rel.mentionedBy.map((s: { id: string }) => s.id).includes(note.id), true, "its 被提到 lists the note");

  // 11. 問 AI reads its words
  const asked = await h.api("/api/ask/ai", {
    method: "POST", headers: { "x-think-key-anthropic": FAKE_CLAUDE_KEY },
    body: JSON.stringify({ text: `講義說什麼 工具：${JSON.stringify([{ name: "read_other_article", input: { id: pdf.id } }])}` }),
  });
  equal(asked.status < 300, true, `asked (${asked.status})`);
  await eventually(async () => h.claude.requests.some((r: any) => JSON.stringify(r.messages).includes("標記2")), true, "問 AI read the PDF's words");

  // 11b. its summary: under 摘要 in its bar, shown only once asked for
  await h.api(`/api/articles/${pdf.id}`, { method: "PATCH", body: JSON.stringify({ summary: "講義的重點是注意力與記憶" }) });
  await owner.reload();
  const toggle = owner.locator(".pdf-article-bar").getByRole("button", { name: "摘要" });
  await visible(toggle);
  await gone(owner.locator(".pdf-article .article-summary"));
  await toggle.click();
  await visible(owner.locator(".pdf-article .article-summary", { hasText: "講義的重點是注意力與記憶" }));
  equal(await toggle.getAttribute("aria-expanded"), "true", "摘要 is open");
  if (process.env.E2E_SHOTS) await owner.screenshot({ path: `${process.env.E2E_SHOTS}/docs-upload-pdf-summary.png` });
  await toggle.click();
  await gone(owner.locator(".pdf-article .article-summary"));

  // the trash: deleted, restored; deleted for good, its file answers 404
  await h.api(`/api/articles/${pdf.id}`, { method: "DELETE" });
  equal((await h.api(`/api/articles/${pdf.id}`)).status, 404, "in the trash");
  equal((await h.api(`/api/trash/${pdf.id}/restore`, { method: "POST" })).status, 200, "restored");
  equal((await h.api(`/api/pdfs/${pdfId}`)).status, 200, "its file is still there");
  await h.api(`/api/articles/${pdf.id}`, { method: "DELETE" });
  equal((await h.api(`/api/trash/${pdf.id}`, { method: "DELETE" })).status, 200, "deleted for good");
  equal((await h.api(`/api/pdfs/${pdfId}`)).status, 404, "its file is gone");

  // 12. a scan (no words): read all the same, and says so
  await owner.goto(`${h.baseUrl}/read`);
  await choose([{ name: "掃描檔.pdf", mimeType: "application/pdf", buffer: makePdf({ pages: 2, title: "掃描的合約", lines: () => [] }) }]);
  await eventually(async () => (await titles()).some((a) => a.title === "掃描的合約"), true, "the scan uploaded");
  const scan = (await titles()).find((a) => a.title === "掃描的合約")!.id;
  await owner.waitForURL(`**/read/${scan}`);
  await visible(owner.getByText("這個 PDF 沒有可以選取的文字", { exact: false }));
  await visible(owner.locator('.pdf-article-view .page[data-page-number="1"]'));
  if (process.env.E2E_SHOTS) await owner.screenshot({ path: `${process.env.E2E_SHOTS}/docs-upload-scan.png` });

  // 13. on a phone: the PDF fits the width
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  const book = makePdf({ pages: 2, title: "手機上讀的講義", salt: "phone" });
  await phone.goto(`${h.baseUrl}/read`);
  const made = await phone.evaluate(async (bytes) => {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), "手機.pdf");
    form.set("title", "手機上讀的講義");
    form.set("words", "第 1 頁");
    return (await (await fetch("/api/pdfs", { method: "POST", body: form })).json()).article.id as string;
  }, [...book]);
  await phone.goto(`${h.baseUrl}/read/${made}`);
  const first = phone.locator('.pdf-article-view .page[data-page-number="1"]');
  await visible(first);
  await eventually(async () => {
    const page = (await first.boundingBox())!;
    const view = (await phone.locator(".pdf-container").boundingBox())!;
    return Math.abs(page.width - view.width) <= 24;
  }, true, "the page fits the phone's width");
  await visible(phone.locator(".article-top .article-path", { hasText: "手機上讀的講義" }));
  equal(await phone.locator(".pdf-article-bar .pdf-article-meta").isVisible(), false, "no 更新於 on a phone");
  if (process.env.E2E_SHOTS) await phone.screenshot({ path: `${process.env.E2E_SHOTS}/docs-upload-phone.png` });

  // (14, 空間已滿, is in scenario single-owner: a site with a quota)
}

/** the page at the top of a PDF article's view */
function topPage(page: Page): Promise<number> {
  return page.locator(".pdf-article-view .pdf-container").evaluate((c) => {
    const pages = [...c.querySelectorAll<HTMLElement>(".page[data-page-number]")];
    return Number((pages.filter((p) => p.offsetTop <= c.scrollTop + 1).pop() ?? pages[0])?.dataset.pageNumber ?? 0);
  });
}
