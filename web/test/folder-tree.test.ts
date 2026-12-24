import { describe, it, expect } from "vitest";
import type { ArticleListItem, FolderRecord } from "@think/shared";
import { ancestorIds, buildTree, folderContents, canDrop, choiceWords, folderPath, markedParts, matchesWords, moveChoices, topOrderMoving } from "../src/reader/folder-tree";

const folder = (id: string, name: string, parentId?: string): FolderRecord => ({ id, name, ...(parentId ? { parentId } : {}), createdAt: 1, updatedAt: 1 });
const article = (id: string, title: string, folderId?: string, createdAt = 1, updatedAt = 1): ArticleListItem =>
  ({ id, title, ...(folderId ? { folderId } : {}), version: 1, createdAt, updatedAt });

const folders = [folder("b", "讀書"), folder("a", "工作"), folder("c", "心理學", "b"), folder("d", "Zeta", "c")];
const articles = [article("x", "乙篇", "b"), article("y", "甲篇", "b"), article("z", "隨手記"), article("w", "孤兒", "gone")];

describe("folder tree", () => {
  it("counts what deleting a folder takes with it: the folders below and the articles in all of them", () => {
    const inD = [...articles, article("v", "深處", "d")];
    expect(folderContents("b", folders, inD)).toEqual({ folders: 2, articles: 3 });
    expect(folderContents("c", folders, inD)).toEqual({ folders: 1, articles: 1 });
    expect(folderContents("a", folders, inD)).toEqual({ folders: 0, articles: 0 });
  });

  it("nests folders and their articles, folders first; folders by name, articles of the same day by name", () => {
    const tree = buildTree(folders, articles);
    expect(tree.unfiled.map((a) => a.id).sort()).toEqual(["w", "z"]);
    expect(tree.roots.map((f) => f.folder.name)).toEqual(["工作", "讀書"]);
    const reading = tree.roots[1]!;
    expect(reading.children.map((f) => f.folder.id)).toEqual(["c"]);
    expect(reading.articles.map((a) => a.title)).toEqual(["乙篇", "甲篇"].sort((p, q) => p.localeCompare(q, "zh-Hant")));  // same day: by name
    expect(reading.children[0]!.children[0]!.folder.id).toBe("d");
  });

  it("lists articles newest first by when they were made, then by name", () => {
    const tree = buildTree([folder("b", "讀書")], [
      article("old", "乙", "b", 100), article("new", "甲", "b", 300), article("mid", "丙", "b", 200),
      article("u1", "一", undefined, 5), article("u2", "龜", undefined, 9),
    ]);
    expect(tree.roots[0]!.articles.map((a) => a.id)).toEqual(["new", "mid", "old"]);
    expect(tree.unfiled.map((a) => a.id)).toEqual(["u2", "u1"]);
  });

  it("lists articles by last edit, or by name, when asked", () => {
    const list = [article("a", "龜", "b", 100, 900), article("b", "乙", "b", 300, 300), article("c", "一", "b", 200, 500)];
    const ids = (order: "updated" | "name") => buildTree([folder("b", "讀書")], list, order).roots[0]!.articles.map((a) => a.id);
    expect(ids("updated")).toEqual(["a", "c", "b"]);
    expect(ids("name")).toEqual([...list].sort((p, q) => p.title.localeCompare(q.title, "zh-Hant")).map((a) => a.id));
  });

  it("turns any order the other way round when asked", () => {
    const list = [article("a", "龜", "b", 100, 900), article("b", "乙", "b", 300, 300), article("c", "一", "b", 200, 500)];
    const ids = (order: "created" | "updated" | "name", reversed: boolean) =>
      buildTree([folder("b", "讀書")], list, order, reversed).roots[0]!.articles.map((a) => a.id);
    expect(ids("created", true)).toEqual(["a", "c", "b"]);
    expect(ids("updated", true)).toEqual(["b", "c", "a"]);
    expect(ids("name", true)).toEqual(ids("name", false).reverse());
    const unfiled = buildTree([], [article("u1", "一", undefined, 5), article("u2", "龜", undefined, 9)], "created", true).unfiled;
    expect(unfiled.map((a) => a.id)).toEqual(["u1", "u2"]);
  });

  it("puts a folder whose parent is missing at the top", () => {
    const tree = buildTree([folder("e", "E", "nope")], []);
    expect(tree.roots.map((f) => f.folder.id)).toEqual(["e"]);
  });

  it("knows a folder's ancestors and its path", () => {
    expect(ancestorIds("d", folders)).toEqual(["b", "c"]);
    expect(ancestorIds(undefined, folders)).toEqual([]);
    expect(folderPath("d", folders)).toEqual(["讀書", "心理學", "Zeta"]);
    expect(folderPath(undefined, folders)).toEqual([]);
  });

  it("refuses to drop a folder into itself or below it", () => {
    expect(canDrop({ type: "folder", id: "b" }, "d", folders)).toBe(false);
    expect(canDrop({ type: "folder", id: "b" }, "b", folders)).toBe(false);
    expect(canDrop({ type: "folder", id: "c" }, "a", folders)).toBe(true);
    expect(canDrop({ type: "folder", id: "c" }, null, folders)).toBe(true);
    expect(canDrop({ type: "article", id: "x" }, "d", folders)).toBe(true);
  });

  it("offers every folder, by path, except a folder itself and what is below it", () => {
    const labels = (moving: { type: "folder" | "article"; id: string }) => moveChoices(moving, folders).map((c) => c.label);
    expect(labels({ type: "article", id: "x" })).toEqual(["工作", "讀書", "讀書 › 心理學", "讀書 › 心理學 › Zeta"]);
    expect(labels({ type: "folder", id: "c" })).toEqual(["工作", "讀書"]);
    expect(labels({ type: "folder", id: "a" })).toEqual(["讀書", "讀書 › 心理學", "讀書 › 心理學 › Zeta"]);
    expect(moveChoices({ type: "folder", id: "b" }, folders).map((c) => c.id)).toEqual(["a"]);
  });

  it("splits a choice's path into the names above it and its own", () => {
    const zeta = moveChoices({ type: "article", id: "x" }, folders).at(-1)!;
    expect([zeta.above, zeta.name]).toEqual([["讀書", "心理學"], "Zeta"]);
  });

  it("finds a folder when every word is in its path, any case or width, and marks where", () => {
    expect(choiceWords("  讀書  ＺＥ ")).toEqual(["讀書", "ze"]);
    expect(matchesWords("讀書 › 心理學 › Zeta", choiceWords("讀書 ze"))).toBe(true);
    expect(matchesWords("讀書 › 心理學 › Zeta", choiceWords("讀書 工作"))).toBe(false);
    expect(matchesWords("anything", [])).toBe(true);
    expect(markedParts("系統設計與設計", ["設計"])).toEqual([
      { text: "系統", marked: false }, { text: "設計", marked: true }, { text: "與", marked: false }, { text: "設計", marked: true }]);
    expect(markedParts("UI Kit", ["ui", "kit"])).toEqual([{ text: "UI", marked: true }, { text: " ", marked: false }, { text: "Kit", marked: true }]);
    expect(markedParts("Ｚeta", ["ze"])).toEqual([{ text: "Ｚe", marked: true }, { text: "ta", marked: false }]);
  });

  describe("the order of the top folders", () => {
    const placed = (id: string, name: string, position?: number, parentId?: string): FolderRecord =>
      ({ ...folder(id, name, parentId), ...(position === undefined ? {} : { position }) });
    const top = [placed("n", "新聞", 2), placed("b", "部落格", 0), placed("p", "待處理", 1), placed("s", "心理學", 5, "b"), placed("z", "Zeta", undefined, "b")];

    it("puts the top folders in the order the owner set, one without a place last by name; subfolders by name", () => {
      const tree = buildTree([...top, placed("y", "儲存文章"), placed("x", "學習")], []);
      expect(tree.roots.map((f) => f.folder.id)).toEqual(["b", "p", "n", "x", "y"]);
      expect(tree.roots[0]!.children.map((f) => f.folder.id)).toEqual(["s", "z"]);
    });

    it("keeps that order whatever the articles' order", () => {
      for (const order of ["created", "updated", "name"] as const) {
        expect(buildTree(top, articles, order).roots.map((f) => f.folder.id)).toEqual(["b", "p", "n"]);
      }
    });

    it("moves a top folder up or down one place; none past either end", () => {
      const roots = buildTree(top, []).roots;
      expect(topOrderMoving(roots, "p", -1)).toEqual(["p", "b", "n"]);
      expect(topOrderMoving(roots, "p", 1)).toEqual(["b", "n", "p"]);
      expect(topOrderMoving(roots, "b", -1)).toBeNull();
      expect(topOrderMoving(roots, "n", 1)).toBeNull();
      expect(topOrderMoving(roots, "s", 1)).toBeNull();
    });
  });
});
