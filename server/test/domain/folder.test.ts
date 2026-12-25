import { describe, it, expect } from "vitest";
import { colorFolder, iconFolder, folderPath, moveFolder, newFolder, nextTopPosition, orderTopFolders, renameFolder, type Folder } from "../../src/domain/folder";
import { DomainError } from "../../src/domain/errors";

const tree = (...folders: Folder[]) => new Map(folders.map((f) => [f.id, f]));

describe("folders", () => {
  it("are created at the top or under a parent, and renamed", () => {
    expect(newFolder("a", "讀書", undefined, 5)).toEqual({ id: "a", name: "讀書", createdAt: 5, updatedAt: 5 });
    expect(newFolder("b", "心理學", "a", 5)).toEqual({ id: "b", name: "心理學", parentId: "a", createdAt: 5, updatedAt: 5 });
    expect(renameFolder(newFolder("a", "讀書", undefined, 5), "閱讀", 9)).toEqual({ id: "a", name: "閱讀", createdAt: 5, updatedAt: 9 });
  });

  it("take an icon of their own, kept with the colour, and the usual one again", () => {
    const a = colorFolder(newFolder("a", "讀書", undefined, 5), "blue", 6);
    const book = iconFolder(a, "book", 9);
    expect(book).toEqual({ ...a, icon: "book", updatedAt: 9 });
    expect(colorFolder(book, null, 10).icon).toBe("book");
    expect(renameFolder(book, "閱讀", 10).icon).toBe("book");
    expect(iconFolder(book, null, 12)).toEqual({ ...a, updatedAt: 12 });
  });

  it("take a colour, and lose it again; renaming and moving keep it", () => {
    const a = newFolder("a", "讀書", undefined, 5);
    const blue = colorFolder(a, "blue", 9);
    expect(blue).toEqual({ ...a, color: "blue", updatedAt: 9 });
    expect(renameFolder(blue, "閱讀", 10).color).toBe("blue");
    expect(moveFolder(blue, null, tree(blue), 11).color).toBe("blue");
    expect(colorFolder(blue, null, 12)).toEqual({ ...a, updatedAt: 12 });
  });

  it("move under another folder or back to the top", () => {
    const a = newFolder("a", "A", undefined, 1);
    const b = newFolder("b", "B", undefined, 1);
    const all = tree(a, b);
    expect(moveFolder(b, "a", all, 7)).toEqual({ ...b, parentId: "a", updatedAt: 7 });
    expect(moveFolder({ ...b, parentId: "a" }, null, all, 8)).toEqual({ ...b, updatedAt: 8 });
  });

  it("never move into themselves or their own descendants", () => {
    const a = newFolder("a", "A", undefined, 1);
    const b = newFolder("b", "B", "a", 1);
    const c = newFolder("c", "C", "b", 1);
    const all = tree(a, b, c);
    expect(() => moveFolder(a, "a", all, 2)).toThrow(DomainError);
    expect(() => moveFolder(a, "c", all, 2)).toThrow(expect.objectContaining({ code: "folder_cycle" }));
    expect(moveFolder(c, "a", all, 2).parentId).toBe("a");
  });

  it("move into a tree that is already broken without going round for ever", () => {
    const a = newFolder("a", "A", "b", 1);
    const b = newFolder("b", "B", "a", 1);
    const c = newFolder("c", "C", "gone", 1);
    const d = newFolder("d", "D", undefined, 1);
    const all = tree(a, b, c, d);
    expect(moveFolder(d, "a", all, 2).parentId).toBe("a");
    expect(moveFolder(d, "c", all, 2).parentId).toBe("c");
    expect(() => moveFolder(b, "a", all, 2)).toThrow(DomainError);
  });

  it("have a path of names from the top", () => {
    const all = tree(newFolder("a", "讀書", undefined, 1), newFolder("b", "心理學", "a", 1));
    expect(folderPath("b", all)).toBe("讀書 / 心理學");
    expect(folderPath("a", all)).toBe("讀書");
    expect(folderPath(undefined, all)).toBe("");
    // a parent that is gone (deleted, or never synced) ends the path
    expect(folderPath("x", all)).toBe("");
  });

  it("stop a path that loops (a broken tree)", () => {
    const all = tree({ ...newFolder("a", "A", "b", 1) }, { ...newFolder("b", "B", "a", 1) });
    expect(folderPath("a", all)).toBe("B / A");
  });

  describe("the order of the top folders", () => {
    const top = (id: string, name: string, position?: number): Folder =>
      ({ ...newFolder(id, name, undefined, 1), ...(position === undefined ? {} : { position }) });

    it("puts a new top folder after every other one", () => {
      expect(nextTopPosition([])).toBe(0);
      expect(nextTopPosition([top("a", "a", 0), top("b", "b", 4), { ...newFolder("c", "c", "a", 1), position: 9 }])).toBe(5);
      expect(nextTopPosition([top("a", "a")])).toBe(0);
    });

    it("numbers the top folders in the order given, keeping updatedAt", () => {
      const a = top("a", "讀書", 0), b = top("b", "部落格", 1), c = top("c", "新聞", 2);
      expect(orderTopFolders([a, b, c], ["c", "a", "b"])).toEqual([{ ...c, position: 0 }, { ...a, position: 1 }, { ...b, position: 2 }]);
    });

    it("refuses an order that is not exactly the top folders now", () => {
      const a = top("a", "讀書", 0), b = top("b", "部落格", 1);
      for (const ids of [["a"], ["a", "b", "x"], ["a", "a"], ["a", "x"], []]) {
        expect(() => orderTopFolders([a, b], ids), ids.join()).toThrow(DomainError);
      }
      try { orderTopFolders([a, b], ["a"]); } catch (err) { expect((err as DomainError).code).toBe("folder_order_changed"); }
    });
  });

  it("are moved to the top after every other top folder, and lose the place when moved below one", () => {
    const a: Folder = { ...newFolder("a", "讀書", undefined, 5), position: 3 };
    const b = newFolder("b", "心理學", "a", 5);
    expect(moveFolder(b, null, tree(a, b), 9, 4)).toEqual({ id: "b", name: "心理學", position: 4, createdAt: 5, updatedAt: 9 });
    // already at the top: it keeps its place
    expect(moveFolder(a, null, tree(a, b), 9, 4).position).toBe(3);
    expect(moveFolder(a, "x", tree(a, b), 9)).not.toHaveProperty("position");
  });
});
