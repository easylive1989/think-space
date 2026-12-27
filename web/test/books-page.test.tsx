import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { EbookRecord, BookRecord } from "@think/shared";
import { api, ApiError } from "../src/api/client";
import { BooksPage } from "../src/books/BooksPage";

const auth = vi.hoisted(() => ({ owner: true }));
vi.mock("../src/auth/auth", () => ({ useAuth: () => ({ owner: auth.owner, loading: false, logout: vi.fn() }) }));
const shelf = vi.hoisted(() => ({ books: [] as EbookRecord[], listed: [] as BookRecord[], categories: [] as { id: string; name: string; books: number }[] }));
vi.mock("../src/api/client", async (orig) => {
  const mod = await orig<typeof import("../src/api/client")>();
  return { ...mod, api: { ...mod.api,
    listEbooks: vi.fn(async () => shelf.books), listBooks: vi.fn(async () => shelf.listed), listBookCategories: vi.fn(async () => shelf.categories), uploadEbook: vi.fn(), renameEbook: vi.fn(),
    setEbookCategory: vi.fn(), deleteEbook: vi.fn(async () => {}),
    createBook: vi.fn(async (input: { title: string }) => ({ id: "l9", ...input, percent: 0, version: 1, createdAt: 0, updatedAt: 0 })) } };
});
// reading a book needs pdf.js; here the browser "reads" a title and nothing else
const facts = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("../src/books/pdf-facts", () => ({ readPdfFacts: facts.read }));

const book = (id: string, title: string, extra: Partial<EbookRecord> = {}): EbookRecord =>
  ({ id, title, format: "pdf", bytes: 1, sha256: id, version: 1, createdAt: 0, updatedAt: 0, ...extra });
const pdf = (name: string, size = 1000) => new File([new Uint8Array(size)], name, { type: "application/pdf" });

// jsdom has no modal dialogs: one shown is just open
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event("close")); };

beforeEach(() => {
  auth.owner = true;
  shelf.books = [
    book("b1", "快思慢想", { author: "康納曼", coverFileId: "c".repeat(32), progress: { locator: { kind: "pdf", page: 9 }, fraction: 0.4 } }),
    book("b2", "原子習慣"),
  ];
  shelf.listed = [];
  shelf.categories = [];
  facts.read.mockResolvedValue({ title: "新書" });
});
afterEach(() => { cleanup(); vi.mocked(api.uploadEbook).mockReset(); vi.mocked(api.createBook).mockClear(); vi.mocked(api.renameEbook).mockReset(); vi.restoreAllMocks(); });

/** 新增書 with a title and, maybe, a file */
async function addBook(title: string, file?: File) {
  fireEvent.click(await screen.findByRole("button", { name: "新增書" }));
  const dialog = screen.getByRole("dialog", { name: "新增書" });
  fireEvent.change(within(dialog).getByLabelText("書名"), { target: { value: title } });
  if (file) fireEvent.change(within(dialog).getByLabelText(/電子書檔/), { target: { files: [file] } });
  await act(async () => { fireEvent.click(within(dialog).getByRole("button", { name: "新增" })); });
}

describe("BooksPage", () => {
  it("is the owner's alone: a visitor is told so, and nothing is asked of the server", () => {
    auth.owner = false;
    render(<BooksPage />);
    expect(screen.getByText(/書庫只有擁有者能使用/)).toBeTruthy();
    expect(api.listEbooks).not.toHaveBeenCalled();
  });

  it("shows each book with its cover, or a coloured one with its title, and how far it was read", async () => {
    render(<BooksPage />);
    const first = await screen.findByRole("link", { name: "快思慢想" });
    expect(first.getAttribute("href")).toBe("/books/b1");
    expect(first.querySelector("img")!.getAttribute("src")).toBe(`/api/files/${"c".repeat(32)}/thumb`);
    expect(screen.getByText("康納曼 · 讀到 40%")).toBeTruthy();
    expect(screen.getByRole("link", { name: "原子習慣" }).querySelector(".book-title")).toBeTruthy();
    expect(screen.getByText("還沒讀")).toBeTruthy();
  });

  it("says what to do on an empty shelf", async () => {
    shelf.books = [];
    render(<BooksPage />);
    expect(await screen.findByText("書庫還沒有書。按「新增書」，可以順便上傳 PDF 或 EPUB。")).toBeTruthy();
  });

  it("puts books without a file on the same shelf, a section a category, with chips to show one", async () => {
    shelf.books[0] = { ...shelf.books[0]!, category: "心理" };
    shelf.listed = [
      { id: "l1", title: "非理性繁榮", author: "席勒", category: "心理", percent: 100, finishedMonth: "2026-10", version: 1, createdAt: 0, updatedAt: 0 },
      { id: "l2", title: "架構整潔之道", category: "軟體", percent: 40, version: 1, createdAt: 0, updatedAt: 0 },
    ];
    render(<BooksPage />);
    const tile = await screen.findByRole("link", { name: "非理性繁榮" });
    expect(tile.getAttribute("href")).toBe("/books/listed/l1");
    expect(screen.getByText("席勒 · 讀完了")).toBeTruthy();
    expect(screen.queryByText(/2026-10/)).toBeNull();
    expect(screen.getByText("讀到 40%")).toBeTruthy();
    expect(tile.closest(".cover-wrap")!.querySelector(".badge")).toBeNull();
    expect(screen.queryByText(/紙本/)).toBeNull();
    const sections = [...document.querySelectorAll(".book-section")].map((s) => s.getAttribute("aria-label"));
    expect(sections).toEqual(["心理", "軟體", "未分類"]);
    expect(within(screen.getByRole("region", { name: "心理" })).getAllByRole("link").map((a) => a.textContent))
      .toEqual(["非理性繁榮", "快思慢想"]);
    const chips = within(screen.getByRole("radiogroup", { name: "類型" })).getAllByRole("radio").map((c) => c.firstChild!.textContent);
    expect(chips).toEqual(["全部", "心理", "軟體", "未分類"]);
  });

  it("puts the sections in the owner's order of categories, with chips for ones without books, and manages them", async () => {
    shelf.categories = [{ id: "c1", name: "軟體", books: 1 }, { id: "c2", name: "空的", books: 0 }, { id: "c3", name: "心理", books: 1 }];
    shelf.listed = [
      { id: "l1", title: "非理性繁榮", category: "心理", percent: 0, version: 1, createdAt: 0, updatedAt: 0 },
      { id: "l2", title: "架構整潔之道", category: "軟體", percent: 0, version: 1, createdAt: 0, updatedAt: 0 },
    ];
    render(<BooksPage />);
    await screen.findByRole("link", { name: "非理性繁榮" });
    await waitFor(() => expect([...document.querySelectorAll(".book-section")].map((s) => s.getAttribute("aria-label")))
      .toEqual(["軟體", "心理", "未分類"]));
    const chips = within(screen.getByRole("radiogroup", { name: "類型" })).getAllByRole("radio");
    expect(chips.map((c) => [c.firstChild!.textContent, c.querySelector(".chip-count")?.textContent])).toEqual(
      [["全部", undefined], ["軟體", "1"], ["空的", "0"], ["心理", "1"], ["未分類", "2"]]);
    fireEvent.click(screen.getByRole("button", { name: "管理類型" }));
    const dialog = screen.getByRole("dialog", { name: "管理類型", hidden: true });
    expect(within(dialog).getAllByRole("button", { name: /^改名/, hidden: true }).map((b) => b.textContent)).toEqual(["軟體", "空的", "心理"]);
    expect((within(dialog).getByRole("button", { name: "把「軟體」往上移", hidden: true }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("sets an e-book's category from its ⋯, offering the ones in use", async () => {
    shelf.listed = [{ id: "l1", title: "非理性繁榮", category: "財富", percent: 0, version: 1, createdAt: 0, updatedAt: 0 }];
    vi.mocked(api.setEbookCategory).mockResolvedValue({ ...shelf.books[1]!, category: "財富", version: 2 });
    render(<BooksPage />);
    await screen.findByRole("link", { name: "原子習慣" });
    fireEvent.click(screen.getByRole("button", { name: "「原子習慣」的選項" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "類型…" }));
    const dialog = screen.getByRole("dialog", { name: "類型" });
    expect([...within(dialog).getByLabelText("類型").querySelectorAll("option")].map((o) => o.textContent)).toEqual(["未分類", "財富", "＋ 新增類型…"]);
    fireEvent.change(within(dialog).getByLabelText("類型"), { target: { value: "財富" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "儲存" }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "財富" })).getByRole("link", { name: "原子習慣" })).toBeTruthy());
    expect(api.setEbookCategory).toHaveBeenCalledWith("b2", 1, "財富");
  });

  it("uploads no e-book on its own: no upload button, and nothing comes of a dropped file", async () => {
    render(<BooksPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    expect(screen.queryByRole("button", { name: "上傳" })).toBeNull();
    expect(screen.queryByLabelText("選擇要上傳的書")).toBeNull();
    const page = document.querySelector(".books-page")!;
    fireEvent.drop(page, { dataTransfer: { types: ["Files"], files: [pdf("drop.pdf")] } });
    expect(api.uploadEbook).not.toHaveBeenCalled();
  });

  it("adds a book with its e-book: read in the browser, uploaded for that book, then its page", async () => {
    window.history.replaceState(null, "", "/books");
    vi.mocked(api.uploadEbook).mockImplementation(async (_input, onProgress) => {
      onProgress?.(0.5);
      return { existing: false, book: book("b3", "新書"), listed: { id: "l9", title: "新書", bookId: "b3", percent: 0, version: 1, createdAt: 0, updatedAt: 0 } };
    });
    render(<BooksPage />);
    await addBook("新書", pdf("new.pdf"));
    expect(api.createBook).toHaveBeenCalledWith({ title: "新書" });
    expect(vi.mocked(api.uploadEbook).mock.calls[0]![0]).toMatchObject({ fileName: "new.pdf", title: "新書", listedBookId: "l9" });
    await waitFor(() => expect(window.location.pathname).toBe("/books/listed/l9"));
  });

  it("adds a book without a file as it did", async () => {
    window.history.replaceState(null, "", "/books");
    render(<BooksPage />);
    await addBook("紙本書");
    expect(api.uploadEbook).not.toHaveBeenCalled();
    await waitFor(() => expect(window.location.pathname).toBe("/books/listed/l9"));
  });

  it("fills a title and author left blank from the e-book", async () => {
    facts.read.mockResolvedValue({ title: "書裡的書名", author: "書裡的作者" });
    vi.mocked(api.uploadEbook).mockResolvedValue({ existing: false, book: book("b3", "書裡的書名"), listed: { id: "l9", title: "書裡的書名", percent: 0, version: 1, createdAt: 0, updatedAt: 0 } });
    render(<BooksPage />);
    await addBook("", pdf("x.pdf"));
    expect(api.createBook).toHaveBeenCalledWith({ title: "書裡的書名", author: "書裡的作者" });
  });

  it("adds nothing for a file that cannot go; keeps the book when the server refuses its file, and says why", async () => {
    render(<BooksPage />);
    await addBook("大書", pdf("大書.pdf", 5_000_001));
    expect(await screen.findByText(/「大書\.pdf」有 5\.0 MB，超過 5 MB 的上限/)).toBeTruthy();
    expect(facts.read).not.toHaveBeenCalled();
    expect(api.createBook).not.toHaveBeenCalled();
    expect(api.uploadEbook).not.toHaveBeenCalled();
    cleanup();
    vi.mocked(api.uploadEbook).mockRejectedValueOnce(new ApiError(409, "book_linked", { error: "book_linked", listedBook: { id: "l1", title: "另一本" } }));
    render(<BooksPage />);
    await addBook("重複的書", pdf("again.pdf"));
    expect(await screen.findByText("已新增「重複的書」，但電子書檔沒有上傳：這個檔案已經連到《另一本》")).toBeTruthy();
    expect(screen.getByRole("button", { name: "打開書的資訊" })).toBeTruthy();
  });

  it("renames a book from its menu, naming the version it was based on", async () => {
    vi.mocked(api.renameEbook).mockResolvedValue(book("b2", "原子習慣（新版）", { version: 2 }));
    render(<BooksPage />);
    fireEvent.click(await screen.findByRole("button", { name: "「原子習慣」的選項" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "改名" }));
    fireEvent.change(screen.getByLabelText("書名"), { target: { value: "原子習慣（新版）" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "儲存" })); });
    expect(api.renameEbook).toHaveBeenCalledWith("b2", 1, "原子習慣（新版）");
    expect(screen.getByRole("link", { name: "原子習慣（新版）" })).toBeTruthy();
  });

  it("deletes a book once asked to confirm", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<BooksPage />);
    const open = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "「原子習慣」的選項" }));
      await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "刪除" })); });
    };
    await open();
    expect(api.deleteEbook).not.toHaveBeenCalled();
    await open();
    expect(confirm).toHaveBeenLastCalledWith("刪除「原子習慣」？提到這本書的卡片會顯示「已刪除的內容」。");
    expect(api.deleteEbook).toHaveBeenCalledWith("b2");
    expect(screen.queryByRole("link", { name: "原子習慣" })).toBeNull();
  });
});

describe("BooksPage opened again", () => {
  it("shows the shelf it had at once", async () => {
    render(<BooksPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    cleanup();
    vi.mocked(api.listEbooks).mockImplementationOnce(() => new Promise(() => {}));
    render(<BooksPage />);
    expect(screen.getByRole("link", { name: "快思慢想" })).toBeTruthy();
  });

  it("lets go of it when the session is over", async () => {
    render(<BooksPage />);
    await screen.findByRole("link", { name: "快思慢想" });
    cleanup();
    vi.mocked(api.listEbooks).mockRejectedValueOnce(new ApiError(401, "unauthorized", null));
    render(<BooksPage />);
    await waitFor(() => expect(screen.queryByRole("link", { name: "快思慢想" })).toBeNull());
  });
});
