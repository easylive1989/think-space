import { Node } from "@tiptap/core";
import { safeMentionLabel } from "@think/shared";

export { MENTION_RE } from "@think/shared";

/**
 * `[[<id>|<label>]]` as an atomic inline node. Without it the markdown serializer escapes
 * the brackets (`\[\[`) and every mention breaks after one edit.
 */
export const MentionLink = Node.create({
  name: "mentionLink",
  inline: true,
  group: "inline",
  atom: true,
  addAttributes: () => ({ id: { default: "" }, label: { default: "" } }),
  parseHTML: () => [{
    tag: "a[data-mention]",
    getAttrs: (el) => ({ id: (el as HTMLElement).dataset.mention, label: (el as HTMLElement).textContent }),
  }],
  renderHTML: ({ node }) => ["a", { class: "mention", "data-mention": node.attrs.id }, node.attrs.label],
  markdownTokenizer: {
    name: "mentionLink",
    level: "inline",
    start: (src: string) => src.indexOf("[["),
    tokenize: (src: string) => {
      const m = /^\[\[([A-Za-z0-9_-]{1,64})\|([^\]]*)\]\]/.exec(src);
      return m ? { type: "mentionLink", raw: m[0], id: m[1], label: m[2] } : undefined;
    },
  },
  parseMarkdown: (token: any) => ({ type: "mentionLink", attrs: { id: token.id, label: token.label } }),
  // untitled images and frames are labelled "[image]"/"[frame]"; raw brackets would break the syntax
  renderMarkdown: (node: any) => `[[${node.attrs.id}|${safeMentionLabel(node.attrs.label)}]]`,
});
