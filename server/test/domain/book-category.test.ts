import { describe, it, expect } from "vitest";
import { categoryName, missingCategories, newCategory, orderCategories, renameCategory, type BookCategory } from "../../src/domain/book-category";
import { DomainError } from "../../src/domain/errors";

const cat = (id: string, name: string, position: number): BookCategory => ({ id, name, position });
const code = (run: () => unknown) => {
  try { run(); } catch (err) { return err instanceof DomainError ? err.code : String(err); }
  return "none";
};

describe("book categories (類型)", () => {
  it("are one line, not blank, and never 未分類 (that is having none)", () => {
    expect(categoryName("  軟體\n 工程 ")).toBe("軟體 工程");
    expect(categoryName("   ")).toBeUndefined();
    expect(categoryName("未分類")).toBeUndefined();
    expect(Array.from(categoryName("字".repeat(300))!)).toHaveLength(200);
  });

  it("are added last, with a name no other one has", () => {
    const list = [cat("a", "軟體工程", 0), cat("b", "自我進化", 1)];
    expect(newCategory("c", " 設計 ", list)).toEqual(cat("c", "設計", 2));
    expect(code(() => newCategory("c", "自我進化", list))).toBe("category_taken");
    expect(code(() => newCategory("c", " ", list))).toBe("invalid_name");
    expect(code(() => newCategory("c", "未分類", list))).toBe("invalid_name");
  });

  it("are renamed, unless another one has the name (its own name again is fine)", () => {
    const list = [cat("a", "軟體工程", 0), cat("b", "自我進化", 1)];
    expect(renameCategory(list[1]!, "自我成長", list)).toEqual(cat("b", "自我成長", 1));
    expect(renameCategory(list[1]!, "自我進化", list)).toEqual(list[1]);
    expect(code(() => renameCategory(list[1]!, "軟體工程", list))).toBe("category_taken");
    expect(code(() => renameCategory(list[1]!, "", list))).toBe("invalid_name");
  });

  it("are put in the order given, which must be every one of them once", () => {
    const list = [cat("a", "A", 0), cat("b", "B", 1), cat("c", "C", 2)];
    expect(orderCategories(list, ["c", "a", "b"])).toEqual([cat("c", "C", 0), cat("a", "A", 1), cat("b", "B", 2)]);
    expect(code(() => orderCategories(list, ["c", "a"]))).toBe("category_order_changed");
    expect(code(() => orderCategories(list, ["c", "a", "a"]))).toBe("category_order_changed");
    expect(code(() => orderCategories(list, ["c", "a", "x"]))).toBe("category_order_changed");
  });

  it("take in a name a book has that is not one yet, after the others", () => {
    const list = [cat("a", "軟體工程", 0)];
    let n = 0;
    expect(missingCategories(list, ["軟體工程", " 新的 ", "新的", "未分類", ""], () => `id${++n}`)).toEqual([cat("id1", "新的", 1)]);
    expect(missingCategories(list, ["軟體工程"], () => "x")).toEqual([]);
  });
});
