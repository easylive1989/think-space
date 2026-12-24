import type { ArticleListItem, FolderRecord } from "@think/shared";
import { compareNames } from "../i18n/format";
import { t } from "../i18n";

export interface FolderNode { folder: FolderRecord; children: FolderNode[]; articles: ArticleListItem[] }
export interface Tree {
  roots: FolderNode[];
  /** articles in no folder, or in one that is gone */
  unfiled: ArticleListItem[];
}

/** what is being dragged in the tree */
export type Dragged = { type: "folder" | "article"; id: string };

const byName = compareNames;

/** how the tree lists articles: newest made first (the default), newest edited first, or by name; each can be turned round */
export type ArticleOrder = "created" | "updated" | "name";
export const ARTICLE_ORDERS: { value: ArticleOrder; label: string }[] = [
  { value: "created", label: t("reader.orderCreated") },
  { value: "updated", label: t("reader.orderUpdated") },
  { value: "name", label: t("reader.orderName") },
];

/** the two ways round of an order, as the menu says them: the usual one first */
export function orderDirections(order: ArticleOrder): [string, string] {
  return order === "name" ? [t("reader.aToZ"), t("reader.zToA")] : [t("reader.newFirst"), t("reader.oldFirst")];
}

function articleCompare(order: ArticleOrder, reversed: boolean): (a: ArticleListItem, b: ArticleListItem) => number {
  const compare = usualCompare(order);
  return reversed ? (a, b) => compare(b, a) : compare;
}

function usualCompare(order: ArticleOrder): (a: ArticleListItem, b: ArticleListItem) => number {
  if (order === "name") return (a, b) => byName(a.title, b.title);
  const at = order === "updated" ? (a: ArticleListItem) => a.updatedAt : (a: ArticleListItem) => a.createdAt;
  return (a, b) => at(b) - at(a) || byName(a.title, b.title);
}

/**
 * folders nest under their parents (a missing parent puts one at the top); the top folders in the order the owner set,
 * the others by name; articles in the order asked (the other way round when `reversed`)
 */
export function buildTree(folders: FolderRecord[], articles: ArticleListItem[], order: ArticleOrder = "created", reversed = false): Tree {
  const byOrder = articleCompare(order, reversed);
  const nodes = new Map(folders.map((f) => [f.id, { folder: f, children: [], articles: [] } as FolderNode]));
  const roots: FolderNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.folder.parentId ? nodes.get(node.folder.parentId) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  const unfiled: ArticleListItem[] = [];
  for (const a of articles) (a.folderId && nodes.get(a.folderId)?.articles || unfiled).push(a);
  const sort = (list: FolderNode[]) => {
    list.sort((a, b) => byName(a.folder.name, b.folder.name));
    for (const n of list) { n.articles.sort(byOrder); sort(n.children); }
  };
  sort(roots);
  // the top folders in the order the owner set (one without a place last, by name, as sorted above)
  const place = (n: FolderNode) => n.folder.position ?? Infinity;
  roots.sort((a, b) => place(a) - place(b) || 0);
  unfiled.sort(byOrder);
  return { roots, unfiled };
}

/** the folder's ancestors from the top, without the folder itself */
export function ancestorIds(id: string | undefined, folders: FolderRecord[]): string[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const ids: string[] = [];
  for (let f = id ? byId.get(id) : undefined; f?.parentId && !ids.includes(f.parentId); f = byId.get(f.parentId)) {
    if (!byId.has(f.parentId)) break;
    ids.unshift(f.parentId);
  }
  return ids;
}

/** the folder and every folder below it */
export function folderAndBelow(id: string, folders: FolderRecord[]): Set<string> {
  const ids = [id];
  for (let i = 0; i < ids.length; i++) for (const f of folders) if (f.parentId === ids[i] && !ids.includes(f.id)) ids.push(f.id);
  return new Set(ids);
}

/** what deleting the folder takes with it: the folders below it, and the articles in it and in them */
export function folderContents(id: string, folders: FolderRecord[], articles: { folderId?: string }[]): { folders: number; articles: number } {
  const inside = folderAndBelow(id, folders);
  return { folders: inside.size - 1, articles: articles.filter((a) => a.folderId && inside.has(a.folderId)).length };
}

/** the names of the folder and its ancestors, from the top; none for no folder */
export function folderPath(id: string | undefined, folders: FolderRecord[]): string[] {
  if (!id) return [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  return [...ancestorIds(id, folders), id].map((x) => byId.get(x)?.name ?? "").filter(Boolean);
}

/** into: a folder id, or null for the top (folders) and 未分類 (articles). A folder never goes into itself or below */
export function canDrop(dragged: Dragged, into: string | null, folders: FolderRecord[]): boolean {
  if (dragged.type === "article" || into === null) return true;
  return into !== dragged.id && !ancestorIds(into, folders).includes(dragged.id);
}

/** a folder one may choose: its id, its path as one label ("讀書 › 心理學"), the names above it and its own name */
export interface FolderChoice { id: string; label: string; above: string[]; name: string; folder: FolderRecord }

/** every folder, in tree order, named by its path ("讀書 › 心理學") */
export function folderChoices(folders: FolderRecord[]): FolderChoice[] {
  const out: FolderChoice[] = [];
  const walk = (nodes: FolderNode[], above: string[]) => {
    for (const n of nodes) {
      const names = [...above, n.folder.name];
      out.push({ id: n.folder.id, label: names.join(" › "), above, name: n.folder.name, folder: n.folder });
      walk(n.children, names);
    }
  };
  walk(buildTree(folders, []).roots, []);
  return out;
}

/** text as a search compares it: full-width letters and digits as half-width, any case as lower */
const folded = (text: string) => text.normalize("NFKC").toLowerCase();

/** the words of a search; none when it is blank */
export const choiceWords = (query: string): string[] => folded(query).split(/\s+/).filter(Boolean);

/** whether every word is somewhere in the text (a folder's whole path, so 讀書 心理 finds 讀書 › 心理學) */
export const matchesWords = (text: string, words: string[]): boolean => {
  const at = folded(text);
  return words.every((w) => at.includes(w));
};

/** the text cut where the words are found, to mark them; a part is marked or not */
export function markedParts(text: string, words: string[]): { text: string; marked: boolean }[] {
  const at = folded(text);
  // NFKC may change a text's length (rarely, for the letters a folder is named with); then nothing is marked
  if (at.length !== text.length || words.length === 0) return [{ text, marked: false }];
  const marked = new Array<boolean>(text.length).fill(false);
  for (const w of words) {
    for (let i = at.indexOf(w); i >= 0; i = at.indexOf(w, i + w.length)) marked.fill(true, i, i + w.length);
  }
  const parts: { text: string; marked: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.marked === marked[i]) last.text += text[i];
    else parts.push({ text: text[i]!, marked: marked[i]! });
  }
  return parts;
}

/** the folders an article or a folder can be moved into, as folderChoices; a folder never into itself or below */
export const moveChoices = (moving: Dragged, folders: FolderRecord[]) =>
  folderChoices(folders).filter((c) => canDrop(moving, c.id, folders));

/** the top folders' order with one moved a place up (-1) or down (1); null when it cannot go that way */
export function topOrderMoving(roots: FolderNode[], id: string, by: -1 | 1): string[] | null {
  const ids = roots.map((n) => n.folder.id);
  const at = ids.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= ids.length) return null;
  [ids[at], ids[to]] = [ids[to]!, ids[at]!];
  return ids;
}
