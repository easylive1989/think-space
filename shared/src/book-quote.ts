/** Han, kana, bopomofo, CJK punctuation and full-width forms: text written without spaces between words (not Hangul) */
const CJK = "[\\u2E80-\\u2FDF\\u3001-\\u303F\\u3040-\\u30FF\\u3100-\\u312F\\u3190-\\u31FF\\u3400-\\u4DBF\\u4E00-\\u9FFF"
  + "\\uF900-\\uFAFF\\uFE30-\\uFE4F\\uFF00-\\uFFEF\\u{20000}-\\u{2FA1F}]";
const NEWLINE_AFTER = new RegExp(`(${CJK})\\n`, "gu");
const NEWLINE_BEFORE = new RegExp(`\\n(?=${CJK})`, "gu");
const SPACE_BETWEEN = new RegExp(`(${CJK}) (?=${CJK})`, "gu");

/** one paragraph: its lines joined as they read */
const joinLines = (p: string) => p
  .replace(/[ \t\f\v\u00a0\u3000]+/g, " ")
  .replace(/ ?\n ?/g, "\n")
  // Chinese runs on from line to line; a PDF's line break is only where the page ended it
  .replace(NEWLINE_AFTER, "$1")
  .replace(NEWLINE_BEFORE, "")
  .replace(/\n/g, " ")
  // nor does it put spaces between characters, as a PDF's text often does
  .replace(SPACE_BETWEEN, "$1")
  .trim();

/**
 * Text selected in a PDF as a quote reads: a line break wherever the page ended a line, so lines are joined (Chinese
 * without a space, other text with one), and the spaces a PDF puts between Chinese characters are dropped. A blank
 * line still parts paragraphs.
 */
export function cleanPdfQuote(text: string): string {
  return text.replace(/\r\n?/g, "\n").split(/\n[ \t\u00a0\u3000]*\n\s*/).map(joinLines).filter(Boolean).join("\n\n");
}

/**
 * Text selected in an EPUB as a quote reads: as the book shows it (an EPUB's text is laid out by the browser, not cut
 * into lines like a PDF's), each line a paragraph, without the indent or the doubled spaces.
 */
export function cleanEpubQuote(text: string): string {
  return text.replace(/\r\n?/g, "\n").split("\n").map((p) => p.replace(/[ \t\f\v\u00a0]+/g, " ").trim()).filter(Boolean).join("\n\n");
}
