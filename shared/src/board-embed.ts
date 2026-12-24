/**
 * A board in an article (2026-11-27, Paul: "讓白板選擇用 embed 的方式放在文章中"): any kind of board, shown in the
 * article as a card that opens, in place, a read-only view of it. Written in the article's markdown as a quote of one
 * line, a marker and a mention of the board with no name of its own:
 *
 *   > [!BOARD] [[<space id>|]]
 *
 * so the board's 被提到 lists the article, a visitor is told of it exactly as of any mention (its summary, or
 * `private`), and the article reads well wherever it goes (a quote naming the board). Its name and kind are looked up
 * as it is drawn, so a renamed board needs no rewrite. A quote that is not exactly this is an ordinary quote.
 */

const ID = "[A-Za-z0-9_-]{1,64}";

/** an embedded board's line, inside its quote (without the `> `) */
export const BOARD_EMBED_LINE = new RegExp(`^[ \\t]*\\[!BOARD\\][ \\t]+\\[\\[(${ID})\\|\\]\\][ \\t]*$`, "i");

/** an embedded board's whole quote line, as the article's markdown has it (one quote mark or more before it) */
export const BOARD_EMBED_QUOTE = new RegExp(`^( {0,3}(?:>[ \\t]?)+)\\[!BOARD\\][ \\t]+\\[\\[(${ID})\\|\\]\\][ \\t]*$`, "gim");

export const isBoardEmbedId = (id: unknown): id is string => typeof id === "string" && new RegExp(`^${ID}$`).test(id);

/** an embedded board's line, inside its quote */
export const boardEmbedLine = (spaceId: string) => `[!BOARD] [[${spaceId}|]]`;

/** an embedded board as the article's markdown keeps it */
export const boardEmbedQuote = (spaceId: string) => `> ${boardEmbedLine(spaceId)}`;

/** the board a quote's text (its lines, without the `> `) embeds; null for any other quote */
export function boardEmbedOf(text: string): string | null {
  const lines = text.replace(/\n+$/, "").split("\n");
  if (lines.length !== 1) return null;
  return BOARD_EMBED_LINE.exec(lines[0]!)?.[1] ?? null;
}
