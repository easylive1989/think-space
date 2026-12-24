import type { ArticleListItem } from "@think/shared";
import type { FolderNode, Tree } from "./folder-tree";

/**
 * The article last opened in the reading area, on this device (localStorage): /read opens it instead of an empty page
 * (Paul, 2026-11-19). One gone since (deleted) gives way to the first article of the tree, as listed.
 */
const KEY = "think.reader.lastArticle";

export function lastArticle(storage: Pick<Storage, "getItem"> | null): string | null {
  try {
    return storage?.getItem(KEY) || null;
  } catch {
    return null;
  }
}

export function rememberLastArticle(storage: Pick<Storage, "setItem"> | null, id: string): void {
  try {
    storage?.setItem(KEY, id);
  } catch {
    // a private window: forgotten
  }
}

/** the first article the tree lists: 未分類 on top, then each top folder in turn, its subfolders before its articles */
export function firstArticle(tree: Tree): ArticleListItem | undefined {
  if (tree.unfiled[0]) return tree.unfiled[0];
  const inside = (node: FolderNode): ArticleListItem | undefined => {
    for (const child of node.children) {
      const found = inside(child);
      if (found) return found;
    }
    return node.articles[0];
  };
  for (const root of tree.roots) {
    const found = inside(root);
    if (found) return found;
  }
  return undefined;
}

/** what /read opens: the one last read while it is still there, else the tree's first; none when there are none */
export function articleToOpen(last: string | null, articles: ArticleListItem[], tree: Tree): string | undefined {
  if (last && articles.some((a) => a.id === last)) return last;
  return firstArticle(tree)?.id;
}
