import type { Editor } from "@tiptap/core";
import type { Bookmark } from "@think/shared";
export { bookmarkToLink } from "../cards/bookmark-node";

let keys = 0;

/**
 * Puts a bookmark of `url` in the article: in place of the line the cursor is on when that line is empty, else after
 * it. It shows the address alone until the page is read (setBookmarkPreview, by the key this gives).
 */
export function putBookmark(editor: Editor, url: string, opts: { replace?: number } = {}): string {
  const key = `bm${++keys}-${Date.now()}`;
  const node = { type: "bookmark", attrs: { url, title: "", description: "", image: null, key } };
  // the line a pasted address went in as a link (bookmarkOffer): that whole line
  const line = opts.replace !== undefined ? editor.state.doc.nodeAt(opts.replace) : null;
  if (line && opts.replace !== undefined) {
    editor.chain().focus().insertContentAt({ from: opts.replace, to: opts.replace + line.nodeSize }, node).run();
    return key;
  }
  const { $from } = editor.state.selection;
  // a table's cells keep one line of words in markdown: a bookmark goes after the table
  for (let d = 1; d <= $from.depth; d++) {
    if ($from.node(d).type.name === "table") {
      editor.chain().focus().insertContentAt($from.after(d), node).run();
      return key;
    }
  }
  const block = $from.depth > 0 ? $from.node($from.depth) : null;
  if (block && block.type.name === "paragraph" && block.content.size === 0) {
    const from = $from.before($from.depth);
    editor.chain().focus().insertContentAt({ from, to: from + block.nodeSize }, node).run();
  } else if (block && $from.depth > 0) {
    editor.chain().focus().insertContentAt($from.after($from.depth), node).run();
  } else {
    editor.chain().focus().insertContent(node).run();
  }
  return key;
}

/**
 * What the page said of itself, put on the bookmark `key` names (where it is now: typing may have moved it), as part of
 * putting it in: undo takes the bookmark away whole. False when that bookmark is gone.
 */
export function setBookmarkPreview(editor: Editor, key: string, b: Bookmark): boolean {
  if (editor.isDestroyed) return false;
  answersOf(editor).set(key, b);
  return fill(editor, key, b);
}

/** each editor's answers by key: a bookmark undone while its page was read comes back by redo still to be filled */
const answers = new WeakMap<Editor, Map<string, Bookmark>>();

function answersOf(editor: Editor): Map<string, Bookmark> {
  let known = answers.get(editor);
  if (!known) {
    const mine = new Map<string, Bookmark>();
    known = mine;
    answers.set(editor, mine);
    editor.on("update", () => {
      if (editor.isDestroyed) return;
      const waiting: string[] = [];
      editor.state.doc.descendants((node) => {
        if (node.type.name === "bookmark" && node.attrs.key && mine.has(node.attrs.key)) waiting.push(node.attrs.key);
        return node.type.name !== "bookmark";
      });
      for (const k of waiting) fill(editor, k, mine.get(k)!);
    });
  }
  return known;
}

function fill(editor: Editor, key: string, b: Bookmark): boolean {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at >= 0) return false;
    if (node.type.name === "bookmark" && node.attrs.key === key) at = pos;
    return true;
  });
  if (at < 0) return false;
  const node = editor.state.doc.nodeAt(at)!;
  const tr = editor.state.tr.setNodeMarkup(at, undefined, {
    ...node.attrs, title: b.title, description: b.description, image: b.image ?? null, key: null,
  });
  tr.setMeta("addToHistory", false);
  editor.view.dispatch(tr);
  return true;
}

/**
 * A pasted address alone on an empty line, as the editor puts it in: a text link, and the line it is on (to make it a
 * bookmark instead, bookmarkOffer's 書籤). Null when this paste is anything else, left to the editor.
 */
export function pasteLink(editor: Editor, url: string): { line: number } | null {
  const { selection } = editor.state;
  const { $from } = selection;
  if (!selection.empty || $from.depth === 0) return null;
  const block = $from.node($from.depth);
  if (block.type.name !== "paragraph" || block.content.size > 0) return null;
  for (let d = 1; d < $from.depth; d++) if (/^table/.test($from.node(d).type.name)) return null;
  const line = $from.before($from.depth);
  editor.chain().focus().insertContent({ type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] }).unsetMark("link").run();
  return { line };
}

/** the line `line` is still just the link to `url` that pasteLink put in */
export function isPastedLink(editor: Editor, line: number, url: string): boolean {
  const node = editor.state.doc.nodeAt(line);
  return !!node && node.type.name === "paragraph" && node.textContent === url && node.childCount === 1
    && node.firstChild!.marks.some((m) => m.type.name === "link" && m.attrs.href === url);
}
