import { describe, expect, it } from "vitest";
import type { ArticleListItem, FolderRecord } from "@think/shared";
import { buildTree } from "../src/reader/folder-tree";
import { articleToOpen, firstArticle, lastArticle, rememberLastArticle } from "../src/reader/last-article";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const folder = (id: string, name: string, parentId?: string, position?: number): FolderRecord =>
  ({ id, name, ...(parentId ? { parentId } : {}), ...(position === undefined ? {} : { position }), createdAt: 1, updatedAt: 1 });
const article = (id: string, folderId?: string, createdAt = 1): ArticleListItem =>
  ({ id, title: id, ...(folderId ? { folderId } : {}), version: 1, createdAt, updatedAt: createdAt });

describe("last article", () => {
  it("remembers the one last read on this device", () => {
    const s = memory();
    expect(lastArticle(s)).toBeNull();
    expect(lastArticle(null)).toBeNull();
    rememberLastArticle(s, "a1");
    expect(lastArticle(s)).toBe("a1");
  });

  it("first in the tree: 未分類 on top, newest first", () => {
    const tree = buildTree([folder("f", "讀書")], [article("old", undefined, 1), article("new", undefined, 2), article("in", "f", 3)]);
    expect(firstArticle(tree)?.id).toBe("new");
  });

  it("with nothing in 未分類: the top folders in their order, a folder's subfolders before its articles", () => {
    const folders = [folder("b", "B", undefined, 0), folder("a", "A", undefined, 1), folder("c", "C", "b")];
    const tree = buildTree(folders, [article("in-a", "a"), article("in-b", "b"), article("in-c", "c")]);
    expect(firstArticle(tree)?.id).toBe("in-c");
    expect(firstArticle(buildTree(folders, [article("in-a", "a")]))?.id).toBe("in-a");
    expect(firstArticle(buildTree(folders, []))).toBeUndefined();
  });

  it("opens the one last read while it is there, else the first", () => {
    const articles = [article("x", undefined, 2), article("y", undefined, 1)];
    const tree = buildTree([], articles);
    expect(articleToOpen("y", articles, tree)).toBe("y");
    expect(articleToOpen("deleted", articles, tree)).toBe("x");
    expect(articleToOpen(null, articles, tree)).toBe("x");
    expect(articleToOpen("y", [], buildTree([], []))).toBeUndefined();
  });
});
