import type { Locator, Page } from "playwright-core";
import sharp from "sharp";
import { answer, equal, eventually, gone, visible, sayYes } from "../assert";
import { makeEpub, makePdf, makeZip } from "../book-fixtures";
import { uploadEbook } from "../fixtures";
import type { Harness } from "../harness";

interface Ebook { id: string; title: string; author?: string; coverFileId?: string; category?: string }

/** pdf.js's code, worker or data files: only the 書庫 may ask for them, and only to read a book */
const isPdfjs = (url: string) => /pdf\.worker|\/pdfjs-[\d.]+\/|pdfjs|pdf_viewer|pdf-facts|PdfReader/i.test(new URL(url).pathname);
/** foliate-js (the EPUB reader) and its unzipping: only to read an EPUB */
const isFoliate = (url: string) => /foliate|epub|\/zip[-.]/i.test(new URL(url).pathname);

/** what a page downloads from this site while it is used */
function requests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (r) => { if (r.url().startsWith("http")) seen.push(r.url()); });
  return seen;
}

export async function run(h: Harness) {
  const books = async () => (await (await h.api("/api/books")).json()) as Ebook[];
  // the bytes themselves, not a path: a path with Chinese in it is silently dropped where the locale is not UTF-8
  const file = (name: string, bytes: Uint8Array, mimeType = "application/pdf") => ({ name, mimeType, buffer: Buffer.from(bytes) });

  const owner = await h.newPage({ loggedIn: true });
  const seen = requests(owner);
  // the home page and the shelf itself never load pdf.js
  await owner.goto(h.baseUrl);
  await owner.getByRole("navigation", { name: "功能列" }).getByRole("link", { name: "書庫" }).click();
  await visible(owner.getByRole("heading", { name: "書庫", level: 1 }));
  await visible(owner.getByText("書庫還沒有書。按「新增書」，可以順便上傳 PDF 或 EPUB。"));
  equal(seen.filter(isPdfjs), [], "pdf.js is not downloaded by the home page or an empty shelf");
  equal(seen.filter(isFoliate), [], "nor is foliate-js");

  type Listed = { id: string; title: string; author?: string; category?: string; bookId?: string; percent: number; coverFileId?: string;
    finishedMonth?: string; };
  const listedBooks = async () => (await (await h.api("/api/listed-books")).json()) as Listed[];
  const listedNamed = async (title: string) => (await listedBooks()).find((b) => b.title === title)!;
  /** a book's category (類型): one of the shelf's from the select, or a new one added from it */
  const pickCategory = async (scope: Page | Locator, name: string) => {
    const select = scope.getByLabel("類型", { exact: true });
    const offered = await select.locator("option").allTextContents();
    if (!offered.includes(name)) {
      await select.selectOption({ label: "＋ 新增類型…" });
      await scope.getByLabel("新的類型名稱").fill(name);
      await scope.getByLabel("新的類型名稱").press("Enter");
    } else {
      await select.selectOption(name);
    }
    await eventually(() => scope.getByLabel("類型", { exact: true }).inputValue(), name, `the category ${name} is chosen`);
  };
  /** 新增書 from the shelf, with what is typed and maybe an e-book */
  const startAdding = async (fields: { title?: string; author?: string; category?: string }, ebook?: ReturnType<typeof file>) => {
    await owner.goto(`${h.baseUrl}/books`);
    await owner.getByRole("button", { name: "新增書" }).click();
    const dialog = owner.getByRole("dialog", { name: "新增書" });
    if (fields.title) await dialog.getByLabel("書名").fill(fields.title);
    if (fields.author) await dialog.getByLabel("作者").fill(fields.author);
    if (fields.category) await pickCategory(dialog, fields.category);
    if (ebook) await dialog.getByLabel(/電子書檔/).setInputFiles(ebook);
    await dialog.getByRole("button", { name: "新增" }).click();
    return dialog;
  };
  const addBook = async (fields: { title?: string; author?: string; category?: string }, ebook?: ReturnType<typeof file>) => {
    await startAdding(fields, ebook);
    await eventually(async () => new URL(owner.url()).pathname.startsWith("/books/listed/"), true, "the new book's page");
  };
  const shelfTile = (title: string) => owner.locator(".book-row", { has: owner.getByRole("link", { name: title, exact: true }) });

  // 2. a PDF with its book: the browser reads its title and author and draws its first page as the cover
  await addBook({ title: "快思慢想" }, file("kahneman.pdf", makePdf({ pages: 3, title: "快思慢想", author: "康納曼" })));
  await visible(owner.getByRole("heading", { name: "快思慢想", level: 1 }));
  await visible(owner.getByRole("region", { name: "電子書檔" }).locator(".badge", { hasText: "PDF" }));
  const [uploaded] = await books();
  equal({ title: uploaded?.title, author: uploaded?.author, cover: !!uploaded?.coverFileId }, { title: "快思慢想", author: "康納曼", cover: true },
    "the book as uploaded");
  equal({ author: (await listedNamed("快思慢想")).author, bookId: (await listedNamed("快思慢想")).bookId }, { author: "康納曼", bookId: uploaded!.id },
    "its info takes the author it gives, and has the file");
  if (!seen.some(isPdfjs)) throw new Error("reading the upload should have loaded pdf.js");
  // its cover is an image the server made (a webp of the first page)
  const cover = await owner.request.get(`${h.baseUrl}/api/files/${uploaded!.coverFileId}/thumb`);
  equal(cover.status(), 200, "the cover is served");
  await owner.goto(`${h.baseUrl}/books`);
  const tile = shelfTile("快思慢想");
  await visible(tile.locator("img.cover-image"));
  await visible(tile.getByText("康納曼 · 還沒讀"));
  equal(await tile.locator(".badge").textContent(), "PDF", "an e-book's card");
  equal(await owner.locator(".book-row").count(), 1, "one card");
  equal(await tile.getByRole("link", { name: "快思慢想", exact: true }).getAttribute("href"), `/books/${uploaded!.id}`, "it opens the reader");

  // 4. the same file for another book: it is the first one's, so that book stays 紙本 and is told why
  const twice = await startAdding({ title: "快思慢想（再一本）" }, file("same.pdf", makePdf({ pages: 3, title: "快思慢想", author: "康納曼" })));
  await visible(twice.getByText("已新增「快思慢想（再一本）」，但電子書檔沒有上傳：這個檔案已經連到《快思慢想》"));
  equal((await books()).length, 1, "a file already on the shelf is not added twice");
  await twice.getByRole("button", { name: "打開書的資訊" }).click();
  await visible(owner.getByRole("heading", { name: "快思慢想（再一本）", level: 1 }));
  await visible(owner.getByRole("button", { name: "上傳電子書檔" }));
  sayYes(owner);
  await owner.getByRole("button", { name: "刪除" }).click();
  await eventually(async () => new URL(owner.url()).pathname, "/books", "back on the shelf");

  // over 5MB, or a file that only says it is a PDF: said at once, and nothing is added
  const big = await startAdding({ title: "掃描版" }, file("掃描版.pdf", makePdf({ pages: 3, fillerBytes: 1_700_000, salt: "big" })));
  await visible(big.getByText(/「掃描版\.pdf」有 5\.\d MB，超過 5 MB 的上限/));
  const fake = await startAdding({ title: "假的" }, file("假的.pdf", new TextEncoder().encode("<html>not a book</html>")));
  await visible(fake.getByText("「假的.pdf」打不開，可能不是 PDF，或檔案壞了"));
  equal({ books: (await books()).length, listed: (await listedBooks()).length }, { books: 1, listed: 1 }, "nothing added for a file that cannot go");

  // an EPUB with no title typed: foliate-js reads its title, authors and its own cover picture (drawn small); pdf.js is not needed
  const before = seen.length;
  const picture = await sharp({ create: { width: 1200, height: 1800, channels: 3, background: "#2a6f97" } }).png().toBuffer();
  await addBook({}, file("dobelli.epub", makeEpub({ title: "思考的藝術", author: "杜伯里", cover: picture }), "application/epub+zip"));
  await visible(owner.getByRole("heading", { name: "思考的藝術", level: 1 }));
  await owner.goto(`${h.baseUrl}/books`);
  const epubTile = shelfTile("思考的藝術");
  await visible(epubTile.locator("img.cover-image"));
  await visible(epubTile.getByText("杜伯里 · 還沒讀"));
  const epub = (await books()).find((b) => b.title === "思考的藝術") as Ebook & { format?: string };
  equal({ format: epub?.format, author: epub?.author, cover: !!epub?.coverFileId }, { format: "epub", author: "杜伯里", cover: true }, "the EPUB as uploaded");
  const epubCover = await owner.request.get(`${h.baseUrl}/api/files/${epub.coverFileId}/display`);
  equal(epubCover.status(), 200, "its cover is served");
  equal((await sharp(await epubCover.body()).metadata()).width! <= 600, true, "its cover was drawn small, not sent as it was");
  const reading = seen.slice(before);
  if (!reading.some(isFoliate)) throw new Error("reading the EPUB should have loaded foliate-js");
  equal(reading.filter(isPdfjs), [], "reading an EPUB does not load pdf.js");

  // an EPUB with several authors and no cover: the shelf shows them all, and a cover made of its title
  await addBook({ title: "推出你的影響力" }, file("nudge.epub", makeEpub({ title: "推出你的影響力", author: ["塞勒", "桑思坦"], salt: "nudge" }), "application/epub+zip"));
  await owner.goto(`${h.baseUrl}/books`);
  await visible(shelfTile("推出你的影響力").getByText("塞勒、桑思坦 · 還沒讀"));
  await visible(shelfTile("推出你的影響力").locator(".book-cover:not(.has-image) .book-title", { hasText: "推出你的影響力" }));

  // a zip that is not an EPUB: the browser cannot open it, and the server would not take it either
  const notEpub = makeZip([{ name: "readme.txt", data: "not a book" }, { name: "notes.txt", data: "still not a book" }]);
  const zip = await startAdding({ title: "壓縮檔" }, file("壓縮檔.epub", notEpub, "application/epub+zip"));
  await visible(zip.getByText("「壓縮檔.epub」打不開，可能不是 EPUB，或檔案壞了"));
  const paper = await (await h.api("/api/listed-books", { method: "POST", body: JSON.stringify({ title: "壓縮檔" }) })).json();
  const refused = await uploadEbook(h, notEpub, { title: "壓縮檔", listedBookId: paper.id }).then(() => "taken", (err: Error) => err.message);
  if (!/415/.test(refused) || !/unsupported_book/.test(refused)) throw new Error(`the server should refuse a zip that is not an EPUB: ${refused}`);
  await h.api(`/api/listed-books/${paper.id}`, { method: "DELETE" });
  equal((await books()).map((b) => b.title).sort(), ["快思慢想", "思考的藝術", "推出你的影響力"].sort(), "only the books are on the shelf");

  // an EPUB may be up to 50MB (a PDF only 5MB): one full of pictures goes up, one over 50MB is refused before it is read
  const photo = await sharp({ create: { width: 1800, height: 1800, channels: 3, background: "#000000", noise: { type: "gaussian", mean: 128, sigma: 60 } } }).png().toBuffer();
  const heavy = makeEpub({ title: "攝影集", cover: photo, salt: "heavy" });
  if (heavy.length <= 5_000_000) throw new Error(`the picture book should be over 5MB, not ${heavy.length} bytes`);
  await addBook({ title: "攝影集" }, file("攝影集.epub", heavy, "application/epub+zip"));
  await visible(owner.getByRole("region", { name: "電子書檔" }).locator(".badge", { hasText: "EPUB" }));
  const heavyBook = (await books()).find((b) => b.title === "攝影集") as Ebook & { format?: string; bytes?: number };
  equal({ format: heavyBook?.format, bytes: heavyBook?.bytes }, { format: "epub", bytes: heavy.length }, "an EPUB over 5MB is taken as it is");
  const tooHeavy = await startAdding({ title: "太大的書" }, file("太大的書.epub", new Uint8Array(50_000_001), "application/epub+zip"));
  await visible(tooHeavy.getByText(/「太大的書\.epub」有 50\.0 MB，超過 EPUB 50 MB 的上限/));
  await h.api(`/api/listed-books/${(await listedNamed("攝影集")).id}`, { method: "DELETE" });
  equal((await books()).map((b) => b.title).sort(), ["快思慢想", "思考的藝術", "推出你的影響力"].sort(), "the picture book is gone again, and nothing was added for the one too big");

  // a phone: the 書庫 is in the tab bar
  const phone = await h.newPage({ loggedIn: true, device: "phone" });
  await phone.goto(h.baseUrl);
  await phone.getByRole("navigation", { name: "分頁列" }).getByRole("link", { name: "書庫" }).click();
  await visible(phone.locator(".book-row", { hasText: "快思慢想" }));

  // a book without a file (read on paper): added from the shelf, its page holds what is known and its reading notes
  await owner.goto(`${h.baseUrl}/books`);
  await owner.getByRole("button", { name: "新增書" }).click();
  const add = owner.getByRole("dialog", { name: "新增書" });
  await add.getByLabel("書名").fill("原子習慣");
  await add.getByLabel("作者").fill("James Clear");
  await pickCategory(add, "自我成長");
  await add.getByRole("button", { name: "新增" }).click();
  await visible(owner.getByRole("heading", { name: "原子習慣", level: 1 }));
  // every field saves itself when it is left (the slider once it rests), a ✓ by the field
  await owner.getByLabel("閱讀進度").focus();
  await owner.keyboard.press("End");
  await visible(owner.getByText("100%", { exact: true }));
  await owner.getByLabel("讀完的月份").fill("2024-03");
  await owner.getByLabel("讀完的月份").press("Enter");
  // no ISBN, no 備註 (2026-12-24)
  await gone(owner.getByLabel("ISBN"));
  await gone(owner.getByLabel("備註"));
  if (process.env.E2E_SHOTS) await owner.screenshot({ path: `${process.env.E2E_SHOTS}/listed-book-fields.png` });
  await eventually(async () => {
    const b = await listedNamed("原子習慣");
    return [b.percent, b.finishedMonth];
  }, [100, "2024-03"], "every field saved itself");
  await owner.reload();
  equal(await owner.getByLabel("閱讀進度").inputValue(), "100", "progress kept after a reload");
  equal(await owner.getByLabel("讀完的月份").inputValue(), "2024-03", "the month kept");
  // a name still being typed in when the page is left with the browser's back is kept
  const listedUrl = owner.url();
  await owner.goto(`${h.baseUrl}/books`);
  await owner.locator(`a[href="${new URL(listedUrl).pathname}"]`).first().click();
  await owner.getByLabel("作者").fill("James Clear（作者）");
  await owner.goBack();
  await eventually(async () => (await listedNamed("原子習慣")).author, "James Clear（作者）", "saved on the way back");
  await owner.goto(listedUrl);
  await owner.getByLabel("作者").fill("James Clear");
  await owner.getByLabel("作者").press("Enter");
  await eventually(async () => (await listedNamed("原子習慣")).author, "James Clear", "saved with Enter");
  // the name cannot be emptied: said, and the saved one stays
  await owner.getByLabel("書名").fill("");
  await owner.getByLabel("書名").press("Enter");
  await visible(owner.getByRole("alert").getByText("書名不能空白"));
  equal((await listedNamed("原子習慣")).title, "原子習慣", "the name is kept");
  await owner.getByLabel("書名").fill("原子習慣");
  await owner.getByLabel("書名").press("Enter");
  await gone(owner.getByRole("alert").getByText("書名不能空白"));

  // its reading notes: an article picked from a list filtered by what is typed, saved at once; whiteboards are not offered
  const notesArticle = (await (await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "原子習慣 心得", body: "習慣是複利" }) })).json()) as { id: string };
  await h.api("/api/articles", { method: "POST", body: JSON.stringify({ title: "別本書的心得", body: "" }) });
  await h.api("/api/spaces", { method: "POST", body: JSON.stringify({ name: "原子習慣 白板" }) });
  await owner.reload();
  const picker = owner.getByRole("combobox", { name: "選讀書筆記" });
  equal(await picker.getAttribute("placeholder"), "找一篇文章", "the field asks for an article");
  const options = owner.getByRole("listbox", { name: "讀書筆記的選項" });
  await picker.fill("原子");
  await visible(options.getByRole("option", { name: "原子習慣 心得" }));
  equal(await options.getByRole("option", { name: "原子習慣 白板" }).count(), 0, "a whiteboard is not offered");
  await picker.fill("白板");
  await visible(options.getByText("找不到"));
  await picker.fill("原子 心得");
  equal(await options.getByRole("option", { name: "別本書的心得" }).count(), 0, "filtered by every word typed");
  await options.getByRole("option", { name: "原子習慣 心得" }).click();
  const notesLink = owner.locator(".notes-picker").getByRole("link", { name: "原子習慣 心得" });
  await visible(notesLink);
  await owner.reload();
  await visible(notesLink);
  await notesLink.click();
  await eventually(async () => new URL(owner.url()).pathname, `/read/${notesArticle.id}`, "the notes article opened");
  await owner.goBack();
  // 拿掉: no notes, after a reload too
  await owner.locator(".notes-picker").getByRole("button", { name: "拿掉" }).click();
  await visible(picker);
  await owner.reload();
  await visible(picker);
  equal(await owner.locator(".notes-picker").getByRole("link").count(), 0, "no notes after 拿掉");
  // a deleted article is no notes
  await picker.fill("原子 心得");
  await owner.getByRole("option", { name: "原子習慣 心得" }).click();
  await visible(notesLink);
  equal((await h.api(`/api/articles/${notesArticle.id}`, { method: "DELETE" })).status, 204, "the notes article deleted");
  await owner.reload();
  await visible(picker);
  equal(await owner.locator(".notes-picker").getByRole("link").count(), 0, "a deleted article is no notes");
  // no blog switch: the blog's build reads every book with a read-only token
  equal(await owner.getByRole("switch").count(), 0, "no blog switch");

  // every book on one shelf as a cover, a section a category (類型)
  await owner.goto(`${h.baseUrl}/books`);
  const atomic = shelfTile("原子習慣");
  await visible(atomic);
  // no cover yet: a coloured one with its title; no badge at all (no 紙本)
  await visible(atomic.locator(".book-cover:not(.has-image) .book-title", { hasText: "原子習慣" }));
  equal(await atomic.locator(".badge").count(), 0, "a book without a file has no badge");
  equal(await shelfTile("思考的藝術").locator(".badge").textContent(), "EPUB", "an e-book keeps its format");
  await visible(atomic.getByText("James Clear · 讀完了"));
  equal(await atomic.getByText("2024-03").count(), 0, "the shelf does not say when a book was finished");
  await visible(shelfTile("思考的藝術").getByText("杜伯里 · 還沒讀"));
  equal((await books()).some((b) => b.title === "原子習慣"), false, "not among the e-books");

  // a second book without a file: the 類型 select offers the shelf's, and a new one
  await owner.getByRole("button", { name: "新增書" }).click();
  const second = owner.getByRole("dialog", { name: "新增書" });
  equal(await second.getByLabel("類型", { exact: true }).locator("option").allTextContents(), ["未分類", "自我成長", "＋ 新增類型…"],
    "the shelf's categories are offered");
  await second.getByLabel("書名").fill("架構整潔之道");
  await pickCategory(second, "軟體工程");
  await second.getByRole("button", { name: "新增" }).click();
  await visible(owner.getByRole("heading", { name: "架構整潔之道", level: 1 }));
  await owner.goto(`${h.baseUrl}/books`);

  const sectionNames = () => owner.locator(".book-section h2").allTextContents();
  await eventually(sectionNames, ["自我成長 1 本", "軟體工程 1 本", "未分類 3 本"], "a section a category, in the order they were added, 未分類 last");

  // an e-book's category is its book's: from its ⋯, its page; it moves to that section, and stays there
  await shelfTile("思考的藝術").hover();
  await owner.getByRole("button", { name: "「思考的藝術」的選項" }).click();
  await owner.getByRole("menuitem", { name: "書的資訊…" }).click();
  await visible(owner.getByRole("heading", { name: "思考的藝術", level: 1 }));
  await pickCategory(owner, "自我成長");
  await visible(owner.getByRole("status").filter({ hasText: "已儲存" }));
  await owner.goto(`${h.baseUrl}/books`);
  const growth = owner.getByRole("region", { name: "自我成長" });
  await visible(growth.getByRole("link", { name: "思考的藝術", exact: true }));
  await eventually(sectionNames, ["自我成長 2 本", "軟體工程 1 本", "未分類 2 本"], "it moved to that section");
  await owner.reload();
  await visible(owner.getByRole("region", { name: "自我成長" }).getByRole("link", { name: "思考的藝術", exact: true }));
  equal((await listedNamed("思考的藝術")).category, "自我成長", "the category is on the server");

  // a chip shows one category, in the address; again shows them all
  const chips = owner.getByRole("radiogroup", { name: "類型" });
  await chips.getByRole("radio", { name: "軟體工程" }).click();
  await eventually(async () => new URL(owner.url()).searchParams.get("category"), "軟體工程", "the category is in the address");
  await eventually(sectionNames, ["軟體工程 1 本"], "only that section");
  await owner.reload();
  await eventually(sectionNames, ["軟體工程 1 本"], "still only that section after a reload");
  await owner.getByRole("radiogroup", { name: "類型" }).getByRole("radio", { name: "軟體工程" }).click();
  await eventually(async () => (await sectionNames()).length, 3, "all of them again");
  equal(new URL(owner.url()).search, "", "nothing in the address");

  // the search: a book's title or author, as it is typed, with the chips; in the address (?q=)
  const searchBox = owner.getByRole("searchbox", { name: "搜尋書名或作者" });
  const query = async () => new URL(owner.url()).searchParams.get("q");
  await searchBox.fill("思考");
  await eventually(sectionNames, ["自我成長 1 本"], "part of a title: only that book, the others' sections gone, the count what is found");
  await visible(owner.getByRole("link", { name: "思考的藝術", exact: true }));
  await eventually(query, "思考", "the search is in the address");
  await searchBox.fill("JAMES");
  await eventually(sectionNames, ["自我成長 1 本"], "an author, in any case");
  await visible(owner.getByRole("link", { name: "原子習慣", exact: true }));
  await searchBox.fill("james 思考");
  await visible(owner.getByText("找不到符合「james 思考」的書"));
  equal(await owner.getByText("書庫還沒有書").count(), 0, "not an empty shelf");
  await searchBox.fill("杜伯里 思考");
  await eventually(sectionNames, ["自我成長 1 本"], "every word, from the title or the author");
  // with a chip: only in that category; back to 全部 the search stays
  await searchBox.fill("之道");
  await eventually(sectionNames, ["軟體工程 1 本"], "found among them all");
  await chips.getByRole("radio", { name: "自我成長" }).click();
  await visible(owner.getByText("找不到符合「之道」的書"));
  equal(await searchBox.inputValue(), "之道", "the search stays with a chip");
  await chips.getByRole("radio", { name: "全部" }).click();
  await eventually(sectionNames, ["軟體工程 1 本"], "back to them all, the search kept");
  await eventually(query, "之道", "still in the address");
  await owner.reload();
  await eventually(() => owner.getByRole("searchbox", { name: "搜尋書名或作者" }).inputValue(), "之道", "the search after a reload");
  await eventually(sectionNames, ["軟體工程 1 本"], "and what it found");
  await owner.getByRole("searchbox", { name: "搜尋書名或作者" }).press("Escape");
  await eventually(async () => (await sectionNames()).length, 3, "Esc: every book again");
  equal(new URL(owner.url()).search, "", "nothing in the address");

  // a cover for a book without a file, from its page
  await atomic.getByRole("link", { name: "原子習慣", exact: true }).click();
  await visible(owner.getByRole("heading", { name: "原子習慣", level: 1 }));
  const art = await sharp({ create: { width: 300, height: 450, channels: 3, background: "#2a9d8f" } }).png().toBuffer();
  await owner.getByLabel("選擇封面圖片").setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: art });
  await visible(owner.getByRole("img", { name: "「原子習慣」的封面" }));
  await visible(owner.getByRole("button", { name: "換封面" }));
  await owner.goto(`${h.baseUrl}/books`);
  await visible(shelfTile("原子習慣").locator("img.cover-image"));
  await visible(shelfTile("原子習慣").locator(".book-name", { hasText: "原子習慣" }));

  // a phone: the same sections and chips, nothing wider than the screen
  await phone.goto(`${h.baseUrl}/books`);
  await visible(phone.getByRole("radiogroup", { name: "類型" }));
  await visible(phone.locator(".book-section h2", { hasText: "自我成長" }));
  await visible(phone.locator(".book-row", { hasText: "原子習慣" }).locator("img.cover-image"));
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "no wider than the phone");
  // its search: across the screen, and still no wider than it
  const phoneSearch = phone.getByRole("searchbox", { name: "搜尋書名或作者" });
  await phoneSearch.fill("原子");
  await eventually(() => phone.locator(".book-section h2").allTextContents(), ["自我成長 1 本"], "the search on a phone");
  const box = (await phoneSearch.boundingBox())!;
  equal(box.x >= 0 && box.x + box.width <= phone.viewportSize()!.width, true, "the search box is on the screen");
  equal(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "nor wider with a search");

  // ── a book without a file given one later ──
  const openInfo = async (title: string) => {
    await owner.goto(`${h.baseUrl}/books/listed/${(await listedNamed(title)).id}`);
    await visible(owner.getByRole("heading", { name: title, level: 1 }));
  };

  // 1. an EPUB uploaded on its page: one card, an EPUB, under its own name, with the file's cover, opening the reader
  await openInfo("架構整潔之道");
  const cleanCover = await sharp({ create: { width: 300, height: 450, channels: 3, background: "#e76f51" } }).png().toBuffer();
  const cleanEpub = makeEpub({ title: "Clean Architecture", author: "Robert C. Martin", cover: cleanCover, salt: "clean" });
  await owner.getByLabel("選擇電子書檔").setInputFiles(file("clean.epub", cleanEpub, "application/epub+zip"));
  const fileRow = owner.getByRole("region", { name: "電子書檔" });
  await visible(fileRow.locator(".badge", { hasText: "EPUB" }));
  await visible(fileRow.getByRole("link", { name: "打開閱讀器" }));
  const clean = (await books()).find((b) => b.title === "Clean Architecture")!;
  equal((await listedNamed("架構整潔之道")).bookId, clean.id, "linked to the uploaded e-book");
  await owner.goto(`${h.baseUrl}/books`);
  const cleanTile = shelfTile("架構整潔之道");
  await visible(cleanTile.locator("img.cover-image"));
  equal(await cleanTile.locator(".badge").textContent(), "EPUB", "an e-book now");
  equal(await owner.locator(".book-row", { hasText: "Clean Architecture" }).count(), 0, "one card, not two");
  await visible(owner.getByRole("region", { name: "軟體工程" }).getByRole("link", { name: "架構整潔之道", exact: true }));
  equal(await cleanTile.getByRole("link", { name: "架構整潔之道", exact: true }).getAttribute("href"), `/books/${clean.id}`, "it opens the reader");

  // 3. how far the reader got is the e-book's; the blog's progress stays as typed
  await h.api(`/api/books/${clean.id}/progress`, { method: "PUT", body: JSON.stringify({ locator: { kind: "epub", cfi: "epubcfi(/6/2!/4/2)" }, fraction: 0.4 }) });
  await owner.reload();
  await visible(shelfTile("架構整潔之道").getByText("讀到 40%"));
  equal((await listedNamed("架構整潔之道")).percent, 0, "the typed progress is left alone");

  // 2. its ⋯ goes to its page, the rest of it still there
  await shelfTile("架構整潔之道").hover();
  await owner.getByRole("button", { name: "「架構整潔之道」的選項" }).click();
  await owner.getByRole("menuitem", { name: "書的資訊…" }).click();
  await visible(owner.getByRole("heading", { name: "架構整潔之道", level: 1 }));
  equal(await owner.getByLabel("類型", { exact: true }).inputValue(), "軟體工程", "its page keeps what was chosen");

  // 管理類型 (2026-11-25): the shelf's categories, added, renamed, ordered and deleted by the owner
  await owner.goto(`${h.baseUrl}/books`);
  const manage = async () => {
    await owner.getByRole("button", { name: "管理類型" }).click();
    const d = owner.getByRole("dialog", { name: /管理類型|刪除/ });
    await visible(d);
    return d;
  };
  const done = async (d: Locator) => { await d.getByRole("button", { name: "完成" }).click(); await gone(d); };
  const chipsNow = () => owner.getByRole("radiogroup", { name: "類型" }).getByRole("radio")
    .evaluateAll((rs) => rs.map((r) => `${r.firstChild?.textContent} ${r.querySelector(".chip-count")?.textContent ?? ""}`.trim()));
  let manager = await manage();
  equal(await manager.getByRole("button", { name: /^改名/ }).allTextContents(), ["自我成長", "軟體工程"], "the categories, in the shelf's order");
  // 1. a new one: a chip with no books yet, offered when a book is added
  await manager.getByLabel("新的類型名稱").fill("設計");
  await manager.getByRole("button", { name: "新增", exact: true }).click();
  await visible(manager.getByRole("button", { name: "改名「設計」" }));
  await manager.getByLabel("新的類型名稱").fill("軟體工程");
  await manager.getByRole("button", { name: "新增", exact: true }).click();
  await visible(manager.getByText("已經有這個類型了"));
  await manager.getByLabel("新的類型名稱").fill("");
  await done(manager);
  await eventually(chipsNow, ["全部", "自我成長 2", "軟體工程 1", "設計 0", "未分類 2"], "a chip for the new one, with no books");
  await owner.getByRole("radiogroup", { name: "類型" }).getByRole("radio", { name: "設計" }).click();
  await visible(owner.getByText("「設計」還沒有書"));
  await owner.goto(`${h.baseUrl}/books`);
  await owner.getByRole("button", { name: "新增書" }).click();
  equal(await owner.getByRole("dialog", { name: "新增書" }).getByLabel("類型", { exact: true }).locator("option").allTextContents(),
    ["未分類", "自我成長", "軟體工程", "設計", "＋ 新增類型…"], "a new book may be given it");
  await owner.keyboard.press("Escape");

  // 2. renamed with every book in it: the shelf, a book's page; a name another one has is refused
  await owner.goto(`${h.baseUrl}/books?category=${encodeURIComponent("自我成長")}`);
  await eventually(sectionNames, ["自我成長 2 本"], "one category in the address");
  manager = await manage();
  await manager.getByRole("button", { name: "改名「軟體工程」" }).click();
  await manager.getByLabel("「軟體工程」的新名稱").fill("設計");
  await manager.getByLabel("「軟體工程」的新名稱").press("Enter");
  await visible(manager.getByText("已經有這個類型了"));
  await manager.getByLabel("「軟體工程」的新名稱").press("Escape");
  await visible(manager.getByRole("button", { name: "改名「軟體工程」" }));
  await manager.getByRole("button", { name: "改名「自我成長」" }).click();
  await manager.getByLabel("「自我成長」的新名稱").fill("自我進化");
  await manager.getByLabel("「自我成長」的新名稱").press("Enter");
  await visible(manager.getByRole("button", { name: "改名「自我進化」" }));
  await done(manager);
  await eventually(sectionNames, ["自我進化 2 本", "軟體工程 1 本", "未分類 2 本"], "the old name in the address: every section again");
  equal((await listedNamed("原子習慣")).category, "自我進化", "renamed on the server");
  await openInfo("思考的藝術");
  equal(await owner.getByLabel("類型", { exact: true }).inputValue(), "自我進化", "a book's page says the new name");

  // 3. ordered: the sections follow, after a reload too, 未分類 last
  await owner.goto(`${h.baseUrl}/books`);
  manager = await manage();
  await manager.getByRole("button", { name: "把「設計」往上移" }).click();
  await eventually(() => manager.getByRole("button", { name: /^改名/ }).allTextContents(), ["自我進化", "設計", "軟體工程"], "moved up");
  await manager.getByRole("button", { name: "把「軟體工程」往上移" }).click();
  await manager.getByRole("button", { name: "把「軟體工程」往上移" }).click();
  await eventually(() => manager.getByRole("button", { name: /^改名/ }).allTextContents(), ["軟體工程", "自我進化", "設計"], "moved to the top");
  await done(manager);
  await eventually(sectionNames, ["軟體工程 1 本", "自我進化 2 本", "未分類 2 本"], "the sections in that order");
  await owner.reload();
  await eventually(chipsNow, ["全部", "軟體工程 1", "自我進化 2", "設計 0", "未分類 2"], "the order is kept");

  // a new one from a book's page, there and then
  await openInfo("架構整潔之道");
  await pickCategory(owner, "商業");
  await visible(owner.getByRole("status").filter({ hasText: "已儲存" }));
  equal((await listedNamed("架構整潔之道")).category, "商業", "the book is in it");

  // 4. deleted with books: they go to another category, or to 未分類; 5. one without books goes at once
  await owner.goto(`${h.baseUrl}/books`);
  manager = await manage();
  await manager.getByRole("button", { name: "刪除「商業」" }).click();
  const deleting = owner.getByRole("dialog", { name: "刪除「商業」？" });
  await visible(deleting.getByText("這個類型裡有 1 本書"));
  await deleting.getByLabel("移到").selectOption({ label: "自我進化" });
  await deleting.getByRole("button", { name: "刪除類型" }).click();
  await visible(owner.getByRole("dialog", { name: "管理類型" }).getByRole("button", { name: "改名「自我進化」" }));
  manager = owner.getByRole("dialog", { name: "管理類型" });
  await eventually(() => owner.locator(".book-section h2").allTextContents(), ["自我進化 3 本", "未分類 2 本"],
    "the book moved to the other category");
  equal((await listedNamed("架構整潔之道")).category, "自我進化", "merged into another category");
  await manager.getByRole("button", { name: "刪除「設計」" }).click();
  await gone(manager.getByRole("button", { name: "改名「設計」" }));
  await manager.getByRole("button", { name: "刪除「軟體工程」" }).click();
  await gone(manager.getByRole("button", { name: "改名「軟體工程」" }));
  await manager.getByRole("button", { name: "刪除「自我進化」" }).click();
  const toUnsorted = owner.getByRole("dialog", { name: "刪除「自我進化」？" });
  equal(await toUnsorted.getByLabel("移到").inputValue(), "", "to 未分類 unless another is chosen");
  await toUnsorted.getByRole("button", { name: "刪除類型" }).click();
  manager = owner.getByRole("dialog", { name: "管理類型" });
  await visible(manager.getByText("還沒有類型。"));
  await done(manager);
  await eventually(sectionNames, ["未分類 5 本"], "the books are in 未分類, none deleted");
  equal((await listedNamed("原子習慣")).category, undefined, "no category on the server");
  equal(((await (await h.api("/api/book-categories")).json()) as unknown[]).length, 0, "no categories left");

  // 7. on a phone: a sheet from the bottom, to add and delete with
  await phone.goto(`${h.baseUrl}/books`);
  await phone.getByRole("button", { name: "管理類型" }).click();
  const sheet = phone.getByRole("dialog", { name: "管理類型" });
  await visible(sheet);
  // (once it has risen into place)
  await eventually(async () => {
    const box = (await sheet.boundingBox())!;
    return Math.round(box.y + box.height) === phone.viewportSize()!.height && Math.round(box.width) === phone.viewportSize()!.width;
  }, true, "a sheet along the bottom of the screen");
  await sheet.getByLabel("新的類型名稱").fill("手機的類型");
  await sheet.getByRole("button", { name: "新增", exact: true }).click();
  await sheet.getByRole("button", { name: "刪除「手機的類型」" }).click();
  await gone(sheet.getByRole("button", { name: "改名「手機的類型」" }));
  await sheet.getByRole("button", { name: "完成" }).click();
  await gone(sheet);

  // its own cover stays first when it gets a file
  const atomicCover = (await listedNamed("原子習慣")).coverFileId!;
  await openInfo("原子習慣");
  await owner.getByLabel("選擇電子書檔").setInputFiles(file("atomic.epub", makeEpub({ title: "Atomic Habits", author: "James Clear", salt: "atomic" }), "application/epub+zip"));
  await visible(owner.getByRole("region", { name: "電子書檔" }).locator(".badge", { hasText: "EPUB" }));
  await owner.goto(`${h.baseUrl}/books`);
  await visible(shelfTile("原子習慣").locator(".badge", { hasText: "EPUB" }));
  equal(await shelfTile("原子習慣").locator("img.cover-image").getAttribute("src"), `/api/files/${atomicCover}/thumb`, "its own cover first");
  equal(await owner.locator(".book-row", { hasText: "Atomic Habits" }).count(), 0, "the uploaded one is not a card of its own");

  // 4. on a book's page too, the same file as another book's is refused, and nothing changes
  await addBook({ title: "快思慢想（紙本）" });
  const ebookCount = (await books()).length;
  await owner.getByLabel("選擇電子書檔").setInputFiles(file("again.pdf", makePdf({ pages: 3, title: "快思慢想", author: "康納曼" })));
  await visible(owner.getByText("這個檔案已經連到《快思慢想》"));
  equal((await books()).length, ebookCount, "no second e-book");
  equal((await listedNamed("快思慢想（紙本）")).bookId, undefined, "still 紙本");

  // 7. the file taken off: no file again, the e-book gone, its highlights kept
  const highlight = await (await h.api("/api/highlights", { method: "POST", body: JSON.stringify({
    quote: "架構的目標", doc: { kind: "book", id: clean.id }, locator: { kind: "epub", cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)" }, where: "第一章",
  }) })).json();
  await openInfo("架構整潔之道");
  sayYes(owner);
  await owner.getByRole("button", { name: "電子書檔的選項" }).click();
  await owner.getByRole("menuitem", { name: "移除電子書檔" }).click();
  await visible(owner.getByRole("button", { name: "上傳電子書檔" }));
  equal((await books()).some((b) => b.id === clean.id), false, "the e-book is gone");
  equal((await h.api(`/api/highlights/${highlight.highlight.id}`)).status, 200, "its highlight is kept");
  await owner.goto(`${h.baseUrl}/books`);
  equal(await shelfTile("架構整潔之道").locator(".badge").count(), 0, "no badge once the file is off");

  // 5. a book deleted with its e-book: asked first, the e-book goes too, its highlights stay
  const atomicFile = (await listedNamed("原子習慣")).bookId!;
  const kept = await (await h.api("/api/highlights", { method: "POST", body: JSON.stringify({
    quote: "每天進步", doc: { kind: "book", id: atomicFile }, locator: { kind: "epub", cfi: "epubcfi(/6/2!/4/2,/1:0,/1:4)" }, where: "第一章",
  }) })).json();
  await openInfo("原子習慣");
  await owner.getByRole("button", { name: "刪除" }).click();
  const asked = await answer(owner);
  await eventually(async () => new URL(owner.url()).pathname, "/books", "back on the shelf");
  equal(asked.includes("電子書檔也會刪掉"), true, `the e-book is named when asked: ${asked}`);
  await gone(shelfTile("原子習慣"));
  equal((await books()).some((b) => b.id === atomicFile), false, "its e-book is gone");
  equal((await h.api(`/api/highlights/${kept.highlight.id}`)).status, 200, "its highlight is kept");

  // 9. a phone: one card, its ⋯ always there
  await phone.goto(`${h.baseUrl}/books`);
  const phoneTile = phone.locator(".book-row", { has: phone.getByRole("link", { name: "思考的藝術", exact: true }) });
  await visible(phoneTile.getByRole("button", { name: "「思考的藝術」的選項" }));
  equal(await phone.locator(".book-row", { hasText: "推出你的影響力" }).count(), 1, "one card on a phone too");
}
