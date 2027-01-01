import type { AskWithin } from "@think/shared";

/**
 * 問 AI's scope (docs/superpowers/specs/2026-12-01-ask-ai-design.md 1, 2): what its tools may find and read. None given
 * is everything; given, only the kinds it names. An article is in when a folder it is in, or one above, is named (null:
 * 未分類); a highlight goes with its book or article, and one typed by hand with the books. What is not in 文件 (the
 * inbox) never is, unless named. What the owner named in the question (`[[id|…]]`, picked with @ or 加上正在看的) is in
 * whatever the scope: an article (of 文件, or the inbox one read under the dialog), a board, a book, a highlight, and a
 * card with the board it is on.
 */
export interface AskScope {
  article(id: string): boolean;
  space(id: string): boolean;
  book(id: string): boolean;
  highlight(doc: { kind: "book" | "article"; id: string } | undefined): boolean;
  /** named in the question (a highlight, a card): in whatever the scope */
  named(id: string): boolean;
}

export interface WithinLookups {
  /** the folder an article of 文件 is in (null: 未分類); undefined: not in 文件 */
  articleFolder(id: string): string | null | undefined;
  /** the folder a folder is in (null: at the top); undefined: no such folder */
  folderParent(id: string): string | null | undefined;
  /** the board a card (a live element) is on; undefined: no such element */
  elementSpace(id: string): string | undefined;
}

/** things named in one question at most */
export const ASK_NAMED_MAX = 20;

/** folders deeper than this are not looked above (a loop in bad data ends) */
const MAX_DEPTH = 100;

export function askWithin(within: AskWithin | undefined, look: WithinLookups, named: readonly string[] = []): AskScope {
  const picked = new Set(named);
  const pickedSpaces = new Set([...picked].map((id) => look.elementSpace(id)).filter((id): id is string => !!id));
  const folders = within?.folders ? new Set(within.folders) : undefined;
  const pick = (list: "all" | string[] | undefined) =>
    !within ? () => true : list === "all" ? () => true : list ? ((s) => (id: string) => s.has(id))(new Set(list)) : () => false;
  const inSpaces = pick(within?.spaces);
  const inBooks = pick(within?.books);
  const space = (id: string) => picked.has(id) || pickedSpaces.has(id) || inSpaces(id);
  const book = (id: string) => picked.has(id) || inBooks(id);
  const article = (id: string) => {
    if (picked.has(id)) return true;
    const at = look.articleFolder(id);
    if (at === undefined) return false;
    if (!within) return true;
    if (!folders) return false;
    if (at === null) return folders.has(null);
    let f: string | null | undefined = at;
    for (let i = 0; f && i < MAX_DEPTH; i++) {
      if (folders.has(f)) return true;
      f = look.folderParent(f);
    }
    return false;
  };
  return {
    article, space, book,
    named: (id) => picked.has(id),
    highlight: (doc) => (!doc ? !within || !!within.books : doc.kind === "book" ? book(doc.id) : article(doc.id)),
  };
}

/** what the model is told of the scope, before the owner's words */
export function describeWithin(
  within: AskWithin | undefined,
  names: { folder(id: string): string | undefined; space(id: string): string | undefined; book(id: string): string | undefined },
): string {
  if (!within) return "範圍：全部（文件、白板、書與畫線；收件匣不算）。";
  const listed = (ids: string[], name: (id: string) => string | undefined, unit: string) => {
    const known = ids.map(name).filter((n): n is string => !!n);
    return known.length === ids.length ? known.join("、") : `${ids.length} ${unit}`;
  };
  const lines = ["範圍：只能用這些地方的內容回答，範圍外的工具會拒絕。"];
  if (within.folders) {
    lines.push(`- 文件的資料夾（含子資料夾）：${within.folders.map((f) => (f === null ? "未分類" : names.folder(f) ?? "（已刪除的資料夾）")).join("、")}`);
  }
  if (within.spaces) lines.push(`- 白板：${within.spaces === "all" ? "全部" : listed(within.spaces, names.space, "個白板")}`);
  if (within.books) lines.push(`- 書與畫線：${within.books === "all" ? "全部" : listed(within.books, names.book, "本書")}`);
  if (lines.length === 1) lines.push("- （沒有選任何地方）");
  return lines.join("\n");
}

/** what something the model has the id of is; a paper book has no e-book file */
export type NamedKind = "article" | "book" | "paper" | "space" | "card" | "highlight";

/** what each kind is called to the model, and the tool that reads it */
export const KIND_READ: Record<NamedKind, { name: string; how: string }> = {
  article: { name: "文章", how: "用 read_other_article 讀" },
  book: { name: "書", how: "用 read_book 讀" },
  paper: { name: "紙本書（沒有電子書檔）", how: "用 read_highlights 讀它的畫線" },
  space: { name: "白板", how: "用 read_other_space 讀" },
  card: { name: "卡片", how: "用 lookup 查" },
  highlight: { name: "畫線", how: "用 lookup 查" },
};

/**
 * what the model is told of what the question names (none: nothing): each thing's id, what it is and the tool that
 * reads it, as an id alone says neither (a book was read as an article, and "not found"; docs/adr/0146). Never its
 * title: that is the owner's content, not ours to put among the instructions
 */
export function describeNamed(named: readonly { id: string; is?: NamedKind }[]): string {
  if (!named.length) return "";
  const line = ({ id, is }: { id: string; is?: NamedKind }) => `- ${id}${is ? `：${KIND_READ[is].name}，${KIND_READ[is].how}` : ""}`;
  return ["使用者指定的（不受範圍限制，先讀它們）：", ...named.map(line)].join("\n");
}
