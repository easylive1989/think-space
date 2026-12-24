import { describe, expect, it } from "vitest";
import { bookPlace } from "../src/ask/book-place";

const epub = {
  title: "深入理解 AI Agent：设计原理与工程实践", unit: "chapter" as const, total: 8,
  toc: [
    { title: "封面", at: 1 }, { title: "第 1 章 Agent 入門", at: 2 }, { title: "第 2 章 上下文工程", at: 3 },
    { title: "第 3 章 RAG 與知識庫", at: 4 }, { title: "第 11 章 評測", at: 7 }, { title: "深入理解 AI Agent", at: 8 },
  ],
};
const pdf = { title: "快思慢想", unit: "page" as const, total: 30, toc: [{ title: "第一部", at: 3 }] };

describe("bookPlace: where a citation of a book points, from its name", () => {
  it("a chapter named whole, after the book's name", () => {
    expect(bookPlace("深入理解 AI Agent · 第 3 章 RAG 與知識庫", epub)).toEqual({ unit: "chapter", n: 4, label: "第 3 章 RAG 與知識庫" });
    expect(bookPlace("深入理解 AI Agent：设计原理与工程实践 第2章上下文工程", epub)).toEqual({ unit: "chapter", n: 3, label: "第 2 章 上下文工程" });
  });

  it("a chapter by its number alone, never another number's", () => {
    expect(bookPlace("深入理解 AI Agent 第 1 章", epub)).toEqual({ unit: "chapter", n: 2, label: "第 1 章 Agent 入門" });
    expect(bookPlace("深入理解 AI Agent 第 11 章", epub)).toEqual({ unit: "chapter", n: 7, label: "第 11 章 評測" });
    expect(bookPlace("深入理解 AI Agent 第 5 章", epub)).toBeUndefined();
  });

  it("not the book itself, nor a name that matches nothing", () => {
    expect(bookPlace("深入理解 AI Agent", epub)).toBeUndefined();
    expect(bookPlace("深入理解 AI Agent · 結語", epub)).toBeUndefined();
  });

  it("a page of a PDF", () => {
    expect(bookPlace("快思慢想 p.12", pdf)).toEqual({ unit: "page", n: 12, label: "p.12" });
    expect(bookPlace("快思慢想 第 2 頁", pdf)).toEqual({ unit: "page", n: 2, label: "p.2" });
    expect(bookPlace("快思慢想 p.31", pdf)).toBeUndefined();
    expect(bookPlace("快思慢想 · 第一部", pdf)).toEqual({ unit: "page", n: 3, label: "第一部" });
  });
});
