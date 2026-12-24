import { describe, it, expect } from "vitest";
import { editBook, isMonth, newBook, attachEbook, setBookCover } from "../../src/domain/book";

describe("a book listed without a file", () => {
  it("is made with a title (未命名 when blank), unread, at version 1", () => {
    expect(newBook("b1", { title: "  系統思考 ", author: " Donella Meadows " }, 5)).toEqual({
      id: "b1", title: "系統思考", author: "Donella Meadows", percent: 0, version: 1, createdAt: 5, updatedAt: 5,
    });
    expect(newBook("b2", { title: " " }, 5).title).toBe("未命名");
  });

  it("is edited against the version it was read at; null takes a field off", () => {
    const b = newBook("b1", { title: "系統思考", category: "思維模型" }, 5);
    const r = editBook(b, { percent: 100, finishedMonth: "2024-05", category: null, notesArticleId: "a1" }, 1, 9);
    expect(r).toEqual({ ok: true, book: { id: "b1", title: "系統思考", percent: 100, finishedMonth: "2024-05",
      notesArticleId: "a1", version: 2, createdAt: 5, updatedAt: 9 } });
    expect(editBook(b, { title: "x" }, 7, 9)).toEqual({ ok: false, conflict: { version: 1 } });
  });

  it("checks months", () => {
    expect(isMonth("2024-05")).toBe(true);
    for (const bad of ["2024-13", "2024-5", "24-05", "2024-05-01"]) expect(isMonth(bad)).toBe(false);
  });

  it("gets a cover without it counting as an edit", () => {
    const book = newBook("b1", { title: "原子習慣" }, 5);
    expect(setBookCover(book, "f1", 9)).toEqual({ ...book, coverFileId: "f1", updatedAt: 9 });
    expect(setBookCover({ ...book, coverFileId: "f1" }, undefined, 9)).toEqual({ ...book, updatedAt: 9 });
  });

  it("is linked to an e-book, or not, without it counting as an edit", () => {
    const book = newBook("b1", { title: "原子習慣" }, 5);
    expect(attachEbook(book, "e1", 9)).toEqual({ ...book, bookId: "e1", updatedAt: 9 });
    expect(attachEbook({ ...book, bookId: "e1" }, undefined, 9)).toEqual({ ...book, updatedAt: 9 });
  });
});
