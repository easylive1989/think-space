import { inlineMarkdownAsText, markdownHeadings, plainText } from "@think/shared";

export interface Heading {
  level: number;
  text: string;
  /** which heading of the body it is, counting from 0, to find it in the rendered HTML */
  index: number;
}

/** the body's headings in order, the ones the article view renders (none inside code blocks), read as it shows them */
export function outlineOf(markdown: string): Heading[] {
  const headings: Heading[] = [];
  let index = 0;
  for (const h of markdownHeadings(markdown)) {
    // an underlined heading can take several lines
    const text = inlineMarkdownAsText(plainText(h.text)).replace(/\n/g, " ").trim();
    // an empty heading has no line in the outline, but the page has it all the same
    if (text) headings.push({ level: h.level, text, index });
    index++;
  }
  return headings;
}
