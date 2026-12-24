import { Mark } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { BACKGROUND_COLORS, BACKGROUND_RE, safeBackgroundText, safeEquals, type BackgroundColor } from "@think/shared";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    textBackground: {
      setTextBackground: (color: BackgroundColor) => ReturnType;
      unsetTextBackground: () => ReturnType;
    };
  }
}

const AT_START = new RegExp(`^(?:${BACKGROUND_RE.source})`);

/** `=={<color>}…==` (文字底色) as a mark, so the words inside stay editable and keep their color, bold and mentions */
export const TextBackgroundMark = Mark.create({
  name: "textBackground",
  // outside the text color (1100) and bold and friends, so `=={yellow}{{red|x}}==` reads back the way it was written
  priority: 1200,
  excludes: "textBackground",
  addAttributes: () => ({ color: { default: "yellow" } }),
  parseHTML: () => [{
    tag: "span[data-background]",
    getAttrs: (el) => {
      const color = (el as HTMLElement).dataset.background as BackgroundColor;
      return BACKGROUND_COLORS.includes(color) ? { color } : false;
    },
  }],
  renderHTML: ({ mark }) => ["span", { class: `tb tb-${mark.attrs.color}`, "data-background": mark.attrs.color }, 0],
  markdownTokenizer: {
    name: "textBackground",
    level: "inline",
    start: (src: string) => src.indexOf("=={"),
    tokenize: (src, _tokens, helpers) => {
      const m = AT_START.exec(src);
      return m ? { type: "textBackground", raw: m[0], color: m[1], tokens: helpers.inlineTokens(m[2]!) } : undefined;
    },
  },
  // marks only text: a mention inside the span ends up beside it (the serializer cannot write a mark around one)
  parseMarkdown: (token: any, helpers: any) =>
    helpers.applyMark("textBackground", helpers.parseInline(token.tokens || []), { color: token.color }),
  renderMarkdown: (node: any, h: any) => `=={${node.attrs.color}}${h.renderChildren(node)}==`,
  // words with a background may not end their span early once written out: `==` and a final `=` become full-width
  addProseMirrorPlugins() {
    const type = this.type;
    return [new Plugin({
      appendTransaction: (trs, _old, state) => {
        if (!trs.some((t) => t.docChanged)) return null;
        const tr = state.tr;
        state.doc.descendants((block, blockPos) => {
          if (!block.isTextblock) return true;
          block.forEach((node, offset, i) => {
            const mark = node.isText && type.isInSet(node.marks);
            if (!mark || !node.text!.includes("=")) return;
            const next = i + 1 < block.childCount ? block.child(i + 1) : null;
            const runEnds = !next || !mark.isInSet(next.marks);
            const safe = runEnds ? safeBackgroundText(node.text!) : safeEquals(node.text!);
            if (safe === node.text) return;
            const from = blockPos + 1 + offset;
            tr.replaceWith(from, from + node.nodeSize, state.schema.text(safe, node.marks));
          });
          return false;
        });
        return tr.docChanged ? tr : null;
      },
    })];
  },
  addCommands() {
    return {
      setTextBackground: (color) => ({ commands }) => commands.setMark(this.name, { color }),
      unsetTextBackground: () => ({ commands }) => commands.unsetMark(this.name),
    };
  },
});
