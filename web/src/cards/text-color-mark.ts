import { Mark } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { COLOR_RE, safeBraces, safeColoredText, TEXT_COLORS, type TextColor } from "@think/shared";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    textColor: {
      setTextColor: (color: TextColor) => ReturnType;
      unsetTextColor: () => ReturnType;
    };
  }
}

const AT_START = new RegExp(`^(?:${COLOR_RE.source})`);

/** `{{<color>|…}}` as a mark, so the words inside stay editable and keep their own bold, italics and mentions */
export const TextColorMark = Mark.create({
  name: "textColor",
  // outside bold and friends, so `{{red|**x**}}` reads back the way it was written
  priority: 1100,
  excludes: "textColor",
  addAttributes: () => ({ color: { default: "red" } }),
  parseHTML: () => [{
    tag: "span[data-color]",
    getAttrs: (el) => {
      const color = (el as HTMLElement).dataset.color as TextColor;
      return TEXT_COLORS.includes(color) ? { color } : false;
    },
  }],
  renderHTML: ({ mark }) => ["span", { class: `tc tc-${mark.attrs.color}`, "data-color": mark.attrs.color }, 0],
  markdownTokenizer: {
    name: "textColor",
    level: "inline",
    start: (src: string) => src.indexOf("{{"),
    tokenize: (src, _tokens, helpers) => {
      const m = AT_START.exec(src);
      return m ? { type: "textColor", raw: m[0], color: m[1], tokens: helpers.inlineTokens(m[2]!) } : undefined;
    },
  },
  // marks only text: a mention inside the span ends up beside it, which looks the same (mentions keep the link color)
  parseMarkdown: (token: any, helpers: any) =>
    helpers.applyMark("textColor", helpers.parseInline(token.tokens || []), { color: token.color }),
  renderMarkdown: (node: any, h: any) => `{{${node.attrs.color}|${h.renderChildren(node)}}}`,
  // colored words may not end their span early once written out: `}}` and a final `}` become full-width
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
            if (!mark || !node.text!.includes("}")) return;
            const next = i + 1 < block.childCount ? block.child(i + 1) : null;
            const runEnds = !next || !mark.isInSet(next.marks);
            const safe = runEnds ? safeColoredText(node.text!) : safeBraces(node.text!);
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
      setTextColor: (color) => ({ commands }) => commands.setMark(this.name, { color }),
      unsetTextColor: () => ({ commands }) => commands.unsetMark(this.name),
    };
  },
});
