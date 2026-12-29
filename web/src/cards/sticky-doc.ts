import type { Extensions, JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { MENTION_RE, safeBackgroundText, safeColoredText, safeEquals, safeMentionLabel, styledRuns } from "@think/shared";
import { MentionLink } from "./mention-link";
import { TextColorMark } from "./text-color-mark";
import { TextBackgroundMark } from "./text-background-mark";
import { CompositionGuard } from "./composition-guard";

/**
 * A sticky note is edited as the text it is stored as (its markdown is drawn when not editing), so its editor knows only lines (paragraphs, or line breaks from Shift+Enter and
 * pasted <br>), mentions, colors and backgrounds (文字底色): no markdown,
 * nothing pasted brings bold or headings along, and `*` or `#` stay as typed.
 */
export const stickyExtensions = (): Extensions => [
  StarterKit.configure({
    heading: false, bold: false, italic: false, strike: false, code: false, codeBlock: false, blockquote: false,
    bulletList: false, orderedList: false, listItem: false, listKeymap: false, horizontalRule: false,
    link: false, underline: false, trailingNode: false,
  }),
  MentionLink,
  TextColorMark,
  TextBackgroundMark,
  CompositionGuard,
];

type Inline = JSONContent;

function lineContent(line: string, color?: string, background?: string): Inline[] {
  const all = [
    ...(color ? [{ type: "textColor", attrs: { color } }] : []),
    ...(background ? [{ type: "textBackground", attrs: { color: background } }] : []),
  ];
  const marks = all.length ? all : undefined;
  const out: Inline[] = [];
  let last = 0;
  const text = (s: string) => { if (s) out.push({ type: "text", text: s, ...(marks ? { marks } : {}) }); };
  for (const m of line.matchAll(MENTION_RE)) {
    text(line.slice(last, m.index));
    out.push({ type: "mentionLink", attrs: { id: m[1], label: m[2] }, ...(marks ? { marks } : {}) });
    last = m.index! + m[0].length;
  }
  text(line.slice(last));
  return out;
}

function lineToParagraph(line: string): JSONContent {
  const content = styledRuns(line).flatMap((run) => lineContent(run.text, run.color, run.background));
  return content.length ? { type: "paragraph", content } : { type: "paragraph" };
}

/** sticky text as an editor document: one paragraph per line */
export function stickyToDoc(text: string): JSONContent {
  return { type: "doc", content: text.split("\n").map(lineToParagraph) };
}

/**
 * the editor document back as sticky text; runs of one background become one `=={background}…==`, and inside it
 * runs of one color one `{{color|…}}`
 */
export function docToSticky(doc: PMNode): string {
  const lines: string[] = [];
  doc.forEach((para) => {
    let line = "";
    // the pieces of a line between hard breaks, each with its color and background
    let pieces: { color: string | null; background: string | null; text: string }[] = [];
    const flush = () => {
      for (let i = 0; i < pieces.length;) {
        const background = pieces[i]!.background;
        let inner = "";
        for (; i < pieces.length && pieces[i]!.background === background;) {
          const color = pieces[i]!.color;
          let text = "";
          for (; i < pieces.length && pieces[i]!.background === background && pieces[i]!.color === color; i++) text += pieces[i]!.text;
          if (background) text = color ? safeEquals(text) : safeBackgroundText(text);
          inner += color ? `{{${color}|${safeColoredText(text)}}}` : text;
        }
        line += background ? `=={${background}}${inner}==` : inner;
      }
      pieces = [];
    };
    para.forEach((node) => {
      if (node.type.name === "hardBreak") { flush(); line += "\n"; return; }
      const markOf = (name: string) => (node.marks.find((m) => m.type.name === name)?.attrs.color as string | undefined) ?? null;
      const text = node.type.name === "mentionLink"
        ? `[[${node.attrs.id}|${safeMentionLabel(node.attrs.label)}]]`
        : node.text ?? "";
      if (text) pieces.push({ color: markOf("textColor"), background: markOf("textBackground"), text });
    });
    flush();
    lines.push(line);
  });
  return lines.join("\n");
}
