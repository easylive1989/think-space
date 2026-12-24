import { describe, expect, it } from "vitest";
import { readBookColumns, rememberBookColumns } from "../src/books/book-columns";

const memory = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
};

describe("a book's columns on this device", () => {
  it("are closed until opened", () => {
    expect(readBookColumns(memory())).toEqual({ toc: false, side: null });
    expect(readBookColumns(null)).toEqual({ toc: false, side: null });
  });
  it("are kept as they were left", () => {
    const storage = memory();
    rememberBookColumns(storage, { toc: true, side: "highlights" });
    expect(readBookColumns(storage)).toEqual({ toc: true, side: "highlights" });
    rememberBookColumns(storage, { toc: false, side: null });
    expect(readBookColumns(storage)).toEqual({ toc: false, side: null });
  });
  it("ignore what they do not know", () => {
    const storage = memory();
    storage.setItem("think.book.side", "toc");
    expect(readBookColumns(storage).side).toBeNull();
  });
});
