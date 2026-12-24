import { Node, type Editor, type Range } from "@tiptap/core";
import { boardEmbedQuote, isBoardEmbedId } from "@think/shared";
import { t } from "../i18n";
import { spaceKindName } from "../i18n/names";
import { mentionResolver, type MentionResolver } from "./mention-resolver";

/**
 * A board embedded in an article (2026-11-27): kept in the markdown as `> [!BOARD] [[<space id>|]]`
 * (shared/src/board-embed.ts). The editor reads one as this block, from ArticleQuote's parsing (cards/markdown.ts),
 * draws it as a line naming the board (looked up), and writes it back as that quote. Only the reader shows the board.
 */

/** what the editor's card says of the board: its name and kind, or that it is gone */
function boardEmbedWords(spaceId: string, resolver: MentionResolver = mentionResolver): { name: string; kind: string; gone: boolean } {
  const s = resolver.get(spaceId);
  if (!s) return { name: "…", kind: t("canvas.board"), gone: false };
  if (s.status === "ok" && s.kind === "space") return { name: s.label, kind: s.boardKind ? spaceKindName(s.boardKind) : t("canvas.board"), gone: false };
  return { name: s.status === "deleted" ? t("canvas.boardDeleted") : t("canvas.boardMissing"), kind: t("canvas.board"), gone: true };
}

/** the board at `pos` made a mention of it, on a line of its own */
function boardEmbedToMention(editor: Editor, pos: number): boolean {
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name !== "boardEmbed") return false;
  const words = boardEmbedWords(node.attrs.space as string);
  return editor.chain().focus().insertContentAt({ from: pos, to: pos + node.nodeSize }, {
    type: "paragraph", content: [{ type: "mentionLink", attrs: { id: node.attrs.space, label: words.gone ? "" : words.name } }],
  }).run();
}

/** `range` (the `[[query` typed) taken out, and the board put in its place as a block of its own */
export function putBoardEmbed(editor: Editor, range: Range, spaceId: string): boolean {
  if (!isBoardEmbedId(spaceId)) return false;
  return editor.chain().focus().deleteRange(range).insertContentAt(range.from, { type: "boardEmbed", attrs: { space: spaceId } }).run();
}

export const BoardEmbedNode = Node.create({
  name: "boardEmbed",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes: () => ({
    space: {
      default: "",
      parseHTML: (el) => (el as HTMLElement).getAttribute("data-board-embed"),
      renderHTML: (a) => ({ "data-board-embed": a.space }),
    },
  }),

  // the editor's own, and the reader's (copied out of an article)
  parseHTML: () => [{ tag: "div[data-board-embed]", getAttrs: (el) => (isBoardEmbedId((el as HTMLElement).getAttribute("data-board-embed")) ? null : false) }],

  renderHTML({ HTMLAttributes }) {
    return ["div", { class: "board-embed-edit", ...HTMLAttributes }];
  },

  renderMarkdown: (node) => boardEmbedQuote(String(node.attrs?.space ?? "")),

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("div");
      dom.className = "board-embed-edit";
      dom.contentEditable = "false";
      dom.setAttribute("data-board-embed", node.attrs.space);
      const kind = document.createElement("span");
      kind.className = "board-embed-edit-kind";
      const name = document.createElement("span");
      name.className = "board-embed-edit-name";
      const draw = () => {
        const words = boardEmbedWords(node.attrs.space as string);
        kind.textContent = words.kind;
        name.textContent = words.name;
        dom.classList.toggle("gone", words.gone);
      };
      draw();
      const unsubscribe = mentionResolver.subscribe(draw);
      const tools = document.createElement("span");
      tools.className = "board-embed-edit-tools";
      const button = (label: string, run: () => void) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "sm";
        b.textContent = label;
        // keeps the editor's selection: the button acts on its own board
        b.addEventListener("mousedown", (e) => e.preventDefault());
        b.addEventListener("click", (e) => {
          e.preventDefault();
          if (editor.isEditable) run();
        });
        return b;
      };
      const at = () => (typeof getPos === "function" ? getPos() : undefined);
      tools.append(
        button(t("boardEmbed.toMention"), () => { const pos = at(); if (pos !== undefined) boardEmbedToMention(editor, pos); }),
        button(t("cards.remove"), () => {
          const pos = at();
          if (pos !== undefined) editor.chain().focus().deleteRange({ from: pos, to: pos + node.nodeSize }).run();
        }),
      );
      const words = document.createElement("span");
      words.className = "board-embed-edit-words";
      words.append(kind, name);
      dom.append(words, tools);
      return {
        dom,
        update(updated) {
          if (updated.type.name !== "boardEmbed") return false;
          node = updated;
          dom.setAttribute("data-board-embed", updated.attrs.space);
          draw();
          return true;
        },
        destroy: unsubscribe,
        stopEvent: (e) => (e.target as HTMLElement | null)?.closest?.(".board-embed-edit-tools") != null,
        ignoreMutation: () => true,
      };
    };
  },
});
