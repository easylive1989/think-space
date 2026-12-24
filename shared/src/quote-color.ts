/**
 * A quote's color (2026-11-22, Paul): written as GitHub's alert marker on the quote's first line, so GitHub and
 * Obsidian show the color too when an article leaves (export). No marker is the default gray quote.
 *
 *   > [!NOTE]
 *   > a blue quote
 */
export const QUOTE_COLORS = ["blue", "green", "purple", "yellow", "red"] as const;
export type QuoteColor = (typeof QUOTE_COLORS)[number];

const MARKS: Record<QuoteColor, string> = { blue: "NOTE", green: "TIP", purple: "IMPORTANT", yellow: "WARNING", red: "CAUTION" };
const BY_MARK = new Map(Object.entries(MARKS).map(([color, mark]) => [mark, color as QuoteColor]));

/** the marker that gives a quote this color */
export const quoteMark = (color: QuoteColor) => `[!${MARKS[color]}]`;

const NAMES = Object.values(MARKS).join("|");
const MARK_ALONE = new RegExp(`^[ \\t]*\\[!(${NAMES})\\][ \\t]*$`, "i");

/** the color a quote's first line names, when the line is a marker and nothing else */
export function quoteColorOf(line: string): QuoteColor | null {
  const m = MARK_ALONE.exec(line);
  return m ? BY_MARK.get(m[1]!.toUpperCase()) ?? null : null;
}

/** a markdown line that is a quote's marker and nothing else (`> [!NOTE]`, nested quotes too) */
export const QUOTE_MARK_RE = new RegExp(`^ {0,3}(?:>[ \\t]?)+\\[!(?:${NAMES})\\][ \\t]*$`, "gim");
