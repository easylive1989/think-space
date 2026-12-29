import { Extension } from "@tiptap/core";
import type { Node as PmNode, ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { DELETED_SOURCE, type HighlightSummary } from "@think/shared";
import { t } from "../i18n";
import type { MentionResolver } from "./mention-resolver";
import { isImeKey } from "../ui/ime";

const KEY = new PluginKey<DecorationSet>("highlightQuotes");

/**
 * a paragraph that is one mention and nothing else, spaces aside (the `[[` picker leaves one after the mention, and
 * the reader's `\s*` lets it be, cards/highlight-quote.ts): its id
 */
const aloneMention = (p: PmNode): string | null => {
  if (p.type.name !== "paragraph") return null;
  let id: string | null = null;
  let alone = true;
  p.forEach((child) => {
    if (!alone) return;
    if (child.type.name === "mentionLink" && id === null) id = child.attrs.id as string;
    else if (!(child.isText && child.text!.trim() === "")) alone = false;
  });
  return alone ? id : null;
};

const wholeHighlight = (resolver: MentionResolver, id: string): (HighlightSummary & { text: string }) | null => {
  const s = resolver.get(id);
  return s?.status === "ok" && s.kind === "highlight" && s.text ? { ...s, text: s.text } : null;
};

/** the paragraph is drawn as a quote: a highlight mentioned alone in it, whose whole quote is known */
const isQuote = (resolver: MentionResolver, node: PmNode | null | undefined): boolean => {
  const id = node && aloneMention(node);
  return !!id && !!wholeHighlight(resolver, id);
};

/** where the quote paragraph a position is in starts, if it is in one */
const quoteAround = (resolver: MentionResolver, $pos: ResolvedPos): number | null =>
  $pos.depth > 0 && isQuote(resolver, $pos.parent) ? $pos.before() : null;

/** the quote taken whole (a NodeSelection of its paragraph): where it starts */
const takenQuote = (resolver: MentionResolver, state: EditorState): number | null =>
  state.selection instanceof NodeSelection && isQuote(resolver, state.selection.node) ? state.selection.from : null;

/** the quote drawn over its paragraph, as the reader draws it (cards/highlight-quote.ts), with 打開原文 and 刪除 for when it is taken */
function quoteDom(s: HighlightSummary & { text: string }, getPos: () => number | undefined, view: EditorView, open: (id: string) => void) {
  const deleted = !s.doc && s.label === DELETED_SOURCE;
  const box = document.createElement("div");
  box.className = `highlight-quote hq-in-editor hl-${s.color}${deleted ? " hq-deleted" : ""}`;
  box.contentEditable = "false";
  const text = document.createElement("span");
  text.className = "hq-text";
  const marked = document.createElement("span");
  marked.textContent = s.text.trim();
  text.append(marked);
  const source = document.createElement("span");
  source.className = "hq-source";
  source.textContent = s.label;
  // the paragraph starts just before the widget (at its start)
  const start = () => { const at = getPos(); return at === undefined ? undefined : at - 1; };
  const tools = document.createElement("span");
  tools.className = "hq-tools";
  tools.setAttribute("role", "group");
  tools.setAttribute("aria-label", s.label);
  const button = (label: string, run: (at: number) => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sm";
    b.textContent = label;
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => {
      e.preventDefault();
      const at = start();
      if (at !== undefined && view.editable) run(at);
    });
    return b;
  };
  if (!deleted) tools.append(button(t("reader.openOriginal"), () => open(s.id)));
  tools.append(button(t("ui.delete"), (at) => {
    const node = view.state.doc.nodeAt(at);
    if (!node) return;
    view.dispatch(caretNear(view.state.tr.delete(at, at + node.nodeSize), at).scrollIntoView());
    view.focus();
  }));
  box.append(tools, text, source);
  // a press takes the whole quote (it is never typed in): its mention is changed by removing it and mentioning again
  box.addEventListener("mousedown", (e) => {
    if ((e.target as HTMLElement).closest(".hq-tools")) return;
    e.preventDefault();
    const at = start();
    if (at === undefined || !view.editable) return;
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at)));
    view.focus();
  });
  return box;
}

/** a caret where something was removed: in the block after it, else the one before */
const caretNear = (tr: Transaction, at: number): Transaction => {
  const $at = tr.doc.resolve(Math.min(at, tr.doc.content.size));
  return tr.setSelection(Selection.findFrom($at, 1, true) ?? Selection.near($at, -1));
};

/**
 * In the article editor, a highlight mentioned alone in its paragraph is drawn as the reader draws it (文章裡的畫線引用),
 * always, wherever the caret is: the caret never goes in it. A press or the arrow keys take it whole (a NodeSelection
 * of its paragraph, with 打開原文 and 刪除 over it); the arrow keys again go past it, Backspace or Delete next to it
 * take it first and remove it the second time. The markdown is the same `[[<id>|…]]` line. Only the paragraphs are
 * looked at (not their words), and only when the article changes or a highlight is looked up.
 */
export const HighlightQuotes = Extension.create<{ resolver: MentionResolver | null; onOpen(id: string): void }>({
  name: "highlightQuotes",
  addOptions: () => ({ resolver: null, onOpen: () => {} }),
  addProseMirrorPlugins() {
    const { resolver } = this.options;
    const open = (id: string) => this.options.onOpen(id);
    if (!resolver) return [];
    const build = (doc: PmNode): DecorationSet => {
      const decos: Decoration[] = [];
      doc.descendants((node, pos) => {
        if (node.isTextblock) {
          const id = aloneMention(node);
          const s = id && wholeHighlight(resolver, id);
          if (s) {
            decos.push(Decoration.node(pos, pos + node.nodeSize, { class: "hq-paragraph" }));
            decos.push(Decoration.widget(pos + 1, (view, getPos) => quoteDom(s, getPos, view, open), {
              side: -1, ignoreSelection: true, stopEvent: () => true, key: `hq:${s.id}:${s.color}:${s.label}:${s.text}:${s.doc ? 1 : 0}`,
            }));
          }
          return false;
        }
        return node.isBlock && !node.isAtom;
      });
      return DecorationSet.create(doc, decos);
    };

    /** the arrow keys and Backspace/Delete next to a quote, or on one taken whole */
    const onKey = (view: EditorView, event: KeyboardEvent): boolean => {
      if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || isImeKey(event)) return false;
      const { state } = view;
      const taken = takenQuote(resolver, state);
      const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
      const backward = event.key === "ArrowUp" || event.key === "ArrowLeft";
      if (taken !== null) {
        const end = taken + state.selection.$from.nodeAfter!.nodeSize;
        if (forward || backward) {
          const $side = state.doc.resolve(forward ? end : taken);
          const next = Selection.findFrom($side, forward ? 1 : -1, true);
          if (!next) return true;
          view.dispatch(state.tr.setSelection(next).scrollIntoView());
          return true;
        }
        if (event.key === "Backspace" || event.key === "Delete") {
          view.dispatch(caretNear(state.tr.delete(taken, end), taken).scrollIntoView());
          return true;
        }
        if (event.key === "Enter") {
          const tr = state.tr.insert(end, state.schema.nodes.paragraph!.create());
          view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 1)).scrollIntoView());
          return true;
        }
        return false;
      }
      const { selection } = state;
      if (!(selection instanceof TextSelection) || !selection.empty) return false;
      const $at = selection.$from;
      if (!$at.parent.isTextblock || $at.depth === 0) return false;
      const take = (at: number) => { view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, at)).scrollIntoView()); return true; };
      // Backspace at the start of the paragraph after it, Delete at the end of the one before: taken first
      if (event.key === "Backspace" && $at.parentOffset === 0) {
        const before = state.doc.resolve($at.before());
        if (isQuote(resolver, before.nodeBefore)) return take($at.before() - before.nodeBefore!.nodeSize);
        return false;
      }
      if (event.key === "Delete" && $at.parentOffset === $at.parent.content.size) {
        const after = state.doc.resolve($at.after());
        if (isQuote(resolver, after.nodeAfter)) return take($at.after());
        return false;
      }
      // the arrow keys at the edge of a paragraph, the next one in that way a quote: taken
      if ((forward || backward) && view.endOfTextblock(event.key === "ArrowDown" ? "down" : event.key === "ArrowUp" ? "up" : forward ? "right" : "left")) {
        const next = Selection.findFrom(state.doc.resolve(forward ? $at.after() : $at.before()), forward ? 1 : -1, true);
        const at = next && quoteAround(resolver, next.$from);
        if (at !== null && at !== undefined) return take(at);
      }
      return false;
    };

    return [new Plugin<DecorationSet>({
      key: KEY,
      state: {
        init: (_, state) => build(state.doc),
        apply: (tr, old, _before, state) => (tr.docChanged || tr.getMeta(KEY) ? build(state.doc) : old),
      },
      props: {
        decorations: (state) => KEY.getState(state),
        handleKeyDown: onKey,
        // typing with a quote taken: nothing goes in it
        handleTextInput: (view) => takenQuote(resolver, view.state) !== null,
      },
      // a caret that lands in a quote's paragraph (a click beside it, the end of a selection let go, undo) takes it whole
      appendTransaction: (trs, _old, state) => {
        if (!trs.some((tr) => tr.selectionSet || tr.docChanged || tr.getMeta(KEY))) return null;
        const { selection } = state;
        if (!(selection instanceof TextSelection) || !selection.empty) return null;
        const at = quoteAround(resolver, selection.$from);
        return at === null ? null : state.tr.setSelection(NodeSelection.create(state.doc, at)).setMeta("addToHistory", false);
      },
      view: (view) => ({
        // a highlight looked up (or looked up again): drawn with what it says now
        destroy: resolver.subscribe(() => {
          if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(KEY, true).setMeta("addToHistory", false));
        }),
      }),
    })];
  },
});
