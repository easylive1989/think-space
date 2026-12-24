import { InputRule, Node, PasteRule, type Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { inlineMath, inlineMathAt, INLINE_MATH_SOURCE, mathBlock, mathBlockAt, MATH_TYPED } from "@think/shared";
import { escapeHtml } from "./mention-html";
import { loadedMath, loadMath } from "./math-loader";
import type { MathRenderer } from "./markdown";

/**
 * 文章裡的數學公式 (2026-11-30): `$\sqrt{a}$` in a line and `$$…$$` as a block of its own (shared/src/math.ts),
 * read by the article's editor as these two nodes and written back as they were. Each is drawn by Temml once it has
 * come (cards/math-loader.ts), its source until then; the toolbar's 公式 puts one in or changes it.
 */

/** a formula's source as written, dollars and all */
const mathSource = (tex: string, display: boolean) => (display ? mathBlock(tex) : inlineMath(tex));

/** inside a formula's box, on the page and in the editor: the formula drawn, its source in red when it cannot be, or its source until Temml has come */
export function mathInnerHtml(tex: string, display: boolean, render: MathRenderer | undefined): string {
  const source = escapeHtml(mathSource(tex, display));
  if (!render) return source;
  const drawn = render(tex, display);
  return "html" in drawn ? drawn.html : `<span class="math-error" title="${escapeHtml(drawn.error)}">${source}</span>`;
}

/** a formula's box, its LaTeX kept on it (so one copied from the page pastes back into the editor as a formula) */
export function mathHtml(tex: string, display: boolean, render: MathRenderer | undefined): string {
  const attrs = `data-math="${display ? "block" : "inline"}" data-tex="${escapeHtml(tex)}"`;
  return display
    ? `<div class="math math-block" ${attrs}>${mathInnerHtml(tex, true, render)}</div>\n`
    : `<span class="math" ${attrs}>${mathInnerHtml(tex, false, render)}</span>`;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    math: {
      /** puts a formula at the cursor, or makes the formula selected this one */
      setMath: (math: { tex: string; display: boolean }) => ReturnType;
      /** takes the formula selected out */
      unsetMath: () => ReturnType;
    };
  }
}

/** the formula selected, as the toolbar edits it, or null */
export function selectedMath(editor: Editor): { tex: string; display: boolean } | null {
  const sel = editor.state.selection;
  if (!(sel instanceof NodeSelection)) return null;
  const name = sel.node.type.name;
  if (name !== "mathInline" && name !== "mathBlock") return null;
  return { tex: String(sel.node.attrs.tex ?? ""), display: name === "mathBlock" };
}

/** asks the toolbar to open its 公式 box on the formula just clicked (reader/ArticleToolbar.tsx listens) */
export const EDIT_MATH_EVENT = "think:edit-math";

function mathView(display: boolean) {
  return ({ node, getPos, editor }: { node: { attrs: Record<string, unknown> }; getPos: (() => number | undefined) | boolean; editor: Editor }) => {
    const dom = document.createElement(display ? "div" : "span");
    dom.className = display ? "math math-block math-edit" : "math math-edit";
    dom.contentEditable = "false";
    let tex = String(node.attrs.tex ?? "");
    const draw = () => {
      dom.setAttribute("data-tex", tex);
      dom.innerHTML = mathInnerHtml(tex, display, loadedMath());
    };
    draw();
    if (!loadedMath()) loadMath().then(draw, () => {});
    dom.addEventListener("click", (e) => {
      if (!editor.isEditable || typeof getPos !== "function") return;
      const pos = getPos();
      if (pos === undefined) return;
      e.preventDefault();
      editor.chain().focus().setNodeSelection(pos).run();
      editor.view.dom.dispatchEvent(new CustomEvent(EDIT_MATH_EVENT, { bubbles: true }));
    });
    return {
      dom,
      update: (next: { type: { name: string }; attrs: Record<string, unknown> }) => {
        if (next.type.name !== (display ? "mathBlock" : "mathInline")) return false;
        tex = String(next.attrs.tex ?? "");
        draw();
        return true;
      },
      ignoreMutation: () => true,
      stopEvent: () => false,
    };
  };
}

const texAttr = {
  tex: {
    default: "",
    parseHTML: (el: HTMLElement) => el.getAttribute("data-tex") ?? "",
    renderHTML: (attrs: Record<string, unknown>) => ({ "data-tex": attrs.tex }),
  },
};

/** the same, once a formula's source ends (its closing `$` just typed) */
const TYPED = new RegExp(`${MATH_TYPED}$`);

/**
 * formulas in text pasted (copied from a page or a chat that writes them in dollars): `$x$`, and `$$x$$` in a line,
 * which is no block there; money and code stay as they are, as on the article's page
 */
const PASTED = new RegExp(`\\$${MATH_TYPED}\\$|${INLINE_MATH_SOURCE}`, "g");

export const MathInline = Node.create({
  name: "mathInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => texAttr,
  parseHTML: () => [{ tag: 'span[data-math="inline"]' }],
  renderHTML: ({ node }) => ["span", { class: "math", "data-math": "inline", "data-tex": node.attrs.tex }, inlineMath(String(node.attrs.tex ?? ""))],
  renderText: ({ node }) => inlineMath(String(node.attrs.tex ?? "")),
  markdownTokenizer: {
    name: "mathInline",
    level: "inline",
    start: (src: string) => src.indexOf("$"),
    tokenize: (src: string) => {
      const m = inlineMathAt(src);
      return m ? { type: "mathInline", raw: m.raw, tex: m.tex } : undefined;
    },
  },
  parseMarkdown: (token: any, helpers: any) => helpers.createNode("mathInline", { tex: token.tex }),
  renderMarkdown: (node: any) => inlineMath(String(node.attrs?.tex ?? "")),
  addNodeView: () => mathView(false) as never,
  addInputRules() {
    return [new InputRule({
      find: TYPED,
      handler: ({ state, range, match }) => {
        state.tr.replaceWith(range.from, range.to, this.type.create({ tex: match[1] }));
      },
    })];
  },
  addPasteRules() {
    return [new PasteRule({
      find: PASTED,
      handler: ({ state, range, match }) => {
        const tex = match[1] ?? match[2];
        if (!tex) return null;
        const code = state.schema.marks.code;
        if (code && state.doc.rangeHasMark(range.from, range.to, code)) return null;
        state.tr.replaceWith(range.from, range.to, this.type.create({ tex }));
      },
    })];
  },
  addCommands() {
    return {
      setMath: ({ tex, display }) => ({ state, chain }) => {
        const sel = state.selection;
        const content = { type: display ? "mathBlock" : "mathInline", attrs: { tex } };
        if (sel instanceof NodeSelection && (sel.node.type.name === "mathInline" || sel.node.type.name === "mathBlock")) {
          return chain().insertContentAt({ from: sel.from, to: sel.to }, content).run();
        }
        return chain().insertContent(content).run();
      },
      unsetMath: () => ({ state, commands }) => {
        const sel = state.selection;
        if (!(sel instanceof NodeSelection) || !/^math(Inline|Block)$/.test(sel.node.type.name)) return false;
        return commands.deleteSelection();
      },
    };
  },
});

export const MathBlock = Node.create({
  name: "mathBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => texAttr,
  parseHTML: () => [{ tag: 'div[data-math="block"]' }],
  renderHTML: ({ node }) => ["div", { class: "math math-block", "data-math": "block", "data-tex": node.attrs.tex }, mathBlock(String(node.attrs.tex ?? ""))],
  renderText: ({ node }) => mathBlock(String(node.attrs.tex ?? "")),
  markdownTokenizer: {
    name: "mathBlock",
    level: "block",
    start: (src: string) => src.search(/^ {0,3}\$\$/m),
    tokenize: (src: string) => {
      const m = mathBlockAt(src);
      return m ? { type: "mathBlock", raw: m.raw, tex: m.tex } : undefined;
    },
  },
  parseMarkdown: (token: any, helpers: any) => helpers.createNode("mathBlock", { tex: token.tex }),
  renderMarkdown: (node: any) => mathBlock(String(node.attrs?.tex ?? "")),
  addNodeView: () => mathView(true) as never,
});
