import type { Extensions, JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { MENTION_RE, safeMentionLabel } from "@think/shared";
import { MentionLink } from "../cards/mention-link";
import { CompositionGuard } from "../cards/composition-guard";

/** a node's editor knows lines and mentions only: nothing pasted brings bold, lists or colours along */
export const nodeExtensions = (): Extensions => [
  StarterKit.configure({
    heading: false, bold: false, italic: false, strike: false, code: false, codeBlock: false, blockquote: false,
    bulletList: false, orderedList: false, listItem: false, listKeymap: false, horizontalRule: false,
    link: false, underline: false, trailingNode: false,
  }),
  MentionLink,
  CompositionGuard,
];

/**
 * A node's words in its editor: lines (paragraphs, or line breaks from Shift+Enter) and mentions. No colours: what
 * looks like `{{red|…}}` stays as typed.
 */
export function nodeToDoc(text: string): JSONContent {
  return {
    type: "doc",
    content: text.split("\n").map((line) => {
      const content: JSONContent[] = [];
      let last = 0;
      const plain = (s: string) => { if (s) content.push({ type: "text", text: s }); };
      for (const m of line.matchAll(MENTION_RE)) {
        plain(line.slice(last, m.index));
        content.push({ type: "mentionLink", attrs: { id: m[1], label: m[2] } });
        last = m.index! + m[0].length;
      }
      plain(line.slice(last));
      return content.length ? { type: "paragraph", content } : { type: "paragraph" };
    }),
  };
}

/** the editor's document back as a node's words: a line per paragraph and line break, mentions as written */
export function docToNode(doc: PMNode): string {
  const lines: string[] = [];
  doc.forEach((para) => {
    let line = "";
    para.forEach((node) => {
      if (node.type.name === "hardBreak") line += "\n";
      else if (node.type.name === "mentionLink") line += `[[${node.attrs.id}|${safeMentionLabel(node.attrs.label)}]]`;
      else line += node.text ?? "";
    });
    lines.push(line);
  });
  return lines.join("\n");
}
